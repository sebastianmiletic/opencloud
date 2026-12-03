const bbb = 'Big_Buck_Bunny_4K.webm';
const sintel = 'Sintel_movie_4K.webm';
const steel = 'Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm';
const blenderMovies = {
  10378: {
    credit: 'Blender Foundation · CC BY 3.0',
    creditURL: 'https://commons.wikimedia.org/wiki/File:Big_Buck_Bunny_4K.webm',
    files: [
      [720, 168474034, `c/c0/${bbb}/${bbb}.720p.vp9.webm`],
      [480, 96645673, `c/c0/${bbb}/${bbb}.480p.vp9.webm`],
      [240, 30448117, `c/c0/${bbb}/${bbb}.240p.vp9.webm`]
    ]
  },
  45745: {
    credit: 'Blender Foundation · CC BY 3.0',
    creditURL: 'https://commons.wikimedia.org/wiki/File:Sintel_movie_4K.webm',
    files: [
      [720, 125513431, `f/f1/${sintel}/${sintel}.720p.vp9.webm`],
      [480, 70387310, `f/f1/${sintel}/${sintel}.480p.vp9.webm`]
    ]
  },
  133701: {
    credit: 'Blender Foundation · CC BY 3.0',
    creditURL: 'https://commons.wikimedia.org/wiki/File:Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm',
    files: [
      [720, 158610336, `1/10/${steel}/${steel}.720p.vp9.webm`],
      [480, 91416943, `1/10/${steel}/${steel}.480p.vp9.webm`]
    ]
  }
};

export function getMovieDownloadSources(id) {
  const movie = Object.hasOwn(blenderMovies, id) ? blenderMovies[id] : null;
  if (!movie) return null;
  return {
    credit: movie.credit, creditURL: movie.creditURL,
    files: movie.files.map(([height, bytes, path]) => ({
      height, bytes, format: 'WebM',
      url: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/' + path
    }))
  };
}
