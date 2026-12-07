//! Read-only sports integration, intentionally separate from movie providers.
use chrono::NaiveDate;
use std::{sync::OnceLock, time::Duration};
use url::Url;

static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
const MAX_BODY_BYTES: usize = 3 * 1024 * 1024;

fn valid_identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 80
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

fn upstream(resource: &str, date: Option<&str>, match_id: Option<&str>, stream_name: Option<&str>) -> Result<Url, String> {
    if matches!(resource, "team-search" | "team-replays") {
        let term = date.map(str::trim).filter(|value| {
            (2..=80).contains(&value.chars().count()) && !value.chars().any(char::is_control)
        }).ok_or("invalid team search")?;
        let (path, kind, limit) = if resource == "team-replays" {
            ("search/v2", "replay", "12")
        } else {
            ("common/v3/search", "team", "20")
        };
        let mut url = Url::parse(&format!("https://site.api.espn.com/apis/{path}")).map_err(|error| error.to_string())?;
        url.query_pairs_mut().append_pair("query", term).append_pair("type", kind).append_pair("limit", limit);
        return Ok(url);
    }
    if resource == "highlight-clip" {
        let id = match_id
            .filter(|value| !value.is_empty() && value.len() <= 12
                && value.bytes().all(|byte| byte.is_ascii_digit()))
            .ok_or("invalid highlight identifier")?;
        return Url::parse(&format!("https://content.core.api.espn.com/v1/video/clips/{id}"))
            .map_err(|error| error.to_string());
    }
    if matches!(resource, "standings" | "scores" | "highlights" | "team-schedule" | "team-news" | "match-summary") {
        let league = match_id
            .filter(|value| !value.is_empty() && value.len() <= 40
                && value.split('.').all(|part| !part.is_empty()
                    && part.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())))
            .ok_or("invalid standings league")?;
        let sport = match league {
            "nba" | "wnba" => "basketball",
            "nfl" => "football",
            "nhl" => "hockey",
            "mlb" => "baseball",
            _ => "soccer",
        };
        let team = if matches!(resource, "team-schedule" | "team-news" | "match-summary") {
            stream_name.filter(|value| !value.is_empty() && value.len() <= 12 && value.bytes().all(|b| b.is_ascii_digit()))
                .ok_or("invalid team identifier")?
        } else { "" };
        let path = match resource {
            "match-summary" => format!("site/v2/sports/{sport}/{league}/summary"),
            "scores" => format!("site/v2/sports/{sport}/{league}/scoreboard"),
            "highlights" | "team-news" => format!("site/v2/sports/{sport}/{league}/news"),
            "team-schedule" => format!("site/v2/sports/{sport}/{league}/teams/{team}/schedule"),
            _ => format!("v2/sports/{sport}/{league}/standings"),
        };
        let mut url = Url::parse(&format!("https://site.api.espn.com/apis/{path}"))
            .map_err(|error| error.to_string())?;
        if matches!(resource, "highlights" | "team-news") {
            url.query_pairs_mut().append_pair("limit", "40");
        }
        if resource == "match-summary" {
            url.query_pairs_mut().append_pair("event", team);
        }
        if resource == "team-news" {
            url.query_pairs_mut().append_pair("team", team);
        }
        if let Some(value) = date.filter(|_| resource == "scores") {
            let parse_day = |day: &str| {
                NaiveDate::parse_from_str(day, "%Y%m%d").ok()
                    .filter(|parsed| parsed.format("%Y%m%d").to_string() == day)
                    .ok_or("invalid score date")
            };
            if let Some((from, to)) = value.split_once('-') {
                let span = (parse_day(to)? - parse_day(from)?).num_days();
                if !(0..=8).contains(&span) { return Err("invalid score date range".into()); }
                url.query_pairs_mut().append_pair("dates", value).append_pair("limit", "100");
            } else {
                parse_day(value)?;
                url.query_pairs_mut().append_pair("dates", value);
            }
        }
        return Ok(url);
    }
    let (route, parameter, value) = match resource {
        "schedule" => {
            let value = date.ok_or("missing match date")?;
            let parsed = NaiveDate::parse_from_str(value, "%Y%m%d").map_err(|_| "invalid match date")?;
            if value.len() != 8 || !value.bytes().all(|b| b.is_ascii_digit()) || parsed.format("%Y%m%d").to_string() != value {
                return Err("invalid match date".into());
            }
            ("home_match", "day", value)
        }
        "streams" => {
            let value = match_id.filter(|value| valid_identifier(value)).ok_or("invalid match identifier")?;
            ("football/stream", "matchId", value)
        }
        "token" => {
            let value = stream_name.filter(|value| valid_identifier(value)).ok_or("invalid stream identifier")?;
            ("token", "streamName", value)
        }
        _ => return Err("unsupported sports resource".into()),
    };
    let mut url = Url::parse(&format!("https://api.cameltv.live/camel-service/ee/sports_live/{route}"))
        .map_err(|error| error.to_string())?;
    url.query_pairs_mut().append_pair(parameter, value);
    Ok(url)
}

#[tauri::command]
pub async fn fetch_sports(resource: String, date: Option<String>, match_id: Option<String>, stream_name: Option<String>) -> Result<serde_json::Value, String> {
    let url = upstream(&resource, date.as_deref(), match_id.as_deref(), stream_name.as_deref())?;
    let client = CLIENT.get_or_init(|| reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("OpenCloud/3 sports")
        .build().map_err(|error| error.to_string())).clone()?;
    let espn = matches!(resource.as_str(), "standings" | "scores" | "highlights" | "highlight-clip" |
        "team-search" | "team-replays" | "team-schedule" | "team-news" | "match-summary");
    let provider = if espn { "ESPN" } else { "Camel" };
    let timeout = if espn { 8 } else { 20 };
    let mut response = client.get(url).timeout(Duration::from_secs(timeout))
        .header(reqwest::header::ACCEPT, "application/json")
        .header(reqwest::header::ACCEPT_LANGUAGE, "en")
        .send().await.map_err(|_| format!("{provider} could not be reached. Try refreshing."))?
        .error_for_status().map_err(|_| format!("{provider} could not be reached. Try refreshing."))?;
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| format!("{provider} returned an incomplete response."))? {
        if body.len() + chunk.len() > MAX_BODY_BYTES {
            return Err(format!("{provider} returned an oversized response."));
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).map_err(|_| format!("{provider} returned an invalid response."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sports_requests_are_read_only_and_have_fixed_destinations() {
        let url = upstream("schedule", Some("20261006"), None, None).unwrap();
        assert_eq!(url.host_str(), Some("api.cameltv.live"));
        assert_eq!(url.path(), "/camel-service/ee/sports_live/home_match");
        assert_eq!(url.query(), Some("day=20261006"));
        let standings = upstream("standings", None, Some("uefa.champions"), None).unwrap();
        assert_eq!(standings.host_str(), Some("site.api.espn.com"));
        assert_eq!(standings.path(), "/apis/v2/sports/soccer/uefa.champions/standings");
        assert!(standings.query().is_none());
        let scores = upstream("scores", Some("20261202"), Some("nba"), None).unwrap();
        assert_eq!(scores.path(), "/apis/site/v2/sports/basketball/nba/scoreboard");
        assert_eq!(scores.query(), Some("dates=20261202"));
        let clips = upstream("highlights", None, Some("nhl"), None).unwrap();
        assert_eq!(clips.path(), "/apis/site/v2/sports/hockey/nhl/news");
        assert_eq!(clips.query(), Some("limit=40"));
        assert!(upstream("scores", Some("20260230"), Some("nba"), None).is_err());
        assert!(upstream("streams", None, Some("jw2r09hk8384rz8"), None).is_ok());
        assert!(upstream("token", None, None, Some("sd-test_Stream")).is_ok());
    }

    #[test]
    fn sports_requests_reject_paths_invalid_dates_and_arbitrary_urls() {
        for resource in ["https://evil.test", "../account", "favorite", ""] {
            assert!(upstream(resource, Some("20261006"), Some("match"), Some("stream")).is_err());
        }
        for date in ["20260230", "20261301", "20261006&url=https://evil.test", "2026-10-06", ""] {
            assert!(upstream("schedule", Some(date), None, None).is_err());
        }
        for identifier in ["", "../secret", "http://localhost", "match?token=1", "name%2Ffoo"] {
            assert!(upstream("streams", None, Some(identifier), None).is_err());
            assert!(upstream("standings", None, Some(identifier), None).is_err());
            assert!(upstream("token", None, None, Some(identifier)).is_err());
        }
    }
}
