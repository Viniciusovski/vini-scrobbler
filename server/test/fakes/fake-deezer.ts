/**
 * In-memory stand-in for the public Deezer API (api.deezer.com): track/artist/album search,
 * artist discographies, albums and paginated album tracks. Errors use Deezer's real shape
 * (HTTP 200 + `{ error: { type, message, code } }`, code 800 = no data, code 4 = quota).
 */
export class FakeDeezer {
  readonly queries: string[] = [];
  readonly paths: string[] = [];
  failWith: 'quota' | 'network' | null = null;

  /** Album 302 has 130 tracks over 2 discs (more than one page of the tracks endpoint). */
  readonly albums = [
    { id: 301, title: 'Master Of Puppets (Remastered)', record_type: 'album', release_date: '1986-03-03', nb_tracks: 2, artist: 'Metallica' },
    { id: 302, title: 'Master Of Puppets (Deluxe Box Set)', record_type: 'album', release_date: '2017-11-10', nb_tracks: 130, artist: 'Metallica' },
    { id: 303, title: 'One', record_type: 'single', release_date: '1989-01-10', nb_tracks: 1, artist: 'Metallica' },
  ];

  readonly fetch: typeof fetch = async (input) => {
    const url = new URL(String(input));
    if (this.failWith === 'network') throw new TypeError('fetch failed');
    this.paths.push(url.pathname + url.search);
    if (this.failWith === 'quota') return json({ error: { type: 'Exception', message: 'Quota limit exceeded', code: 4 } });

    const path = url.pathname;
    const q = url.searchParams.get('q') ?? '';
    const index = Number(url.searchParams.get('index') ?? 0);
    const limit = Number(url.searchParams.get('limit') ?? 25);
    if (q) this.queries.push(q);

    if (path === '/search/track') return this.searchTracks(q);
    if (path === '/search/artist') {
      const artists = [
        { id: 119, name: 'Metallica', picture_medium: 'https://e-cdns-images.dzcdn.net/a.jpg', nb_album: 3, nb_fan: 1000 },
        { id: 120, name: 'Metallica Tribute', nb_album: 1 },
      ].filter((a) => a.name.toLowerCase().includes(q.toLowerCase()));
      return json({ data: artists.slice(0, limit), total: artists.length });
    }
    if (path === '/search/album') {
      const data = this.albums.filter((a) => a.title.toLowerCase().includes(q.toLowerCase())).map((a) => this.album(a));
      return json({ data: data.slice(0, limit), total: data.length });
    }
    const artistAlbums = /^\/artist\/(\d+)\/albums$/.exec(path);
    if (artistAlbums) {
      if (artistAlbums[1] !== '119') return json({ error: { type: 'DataException', message: 'no data', code: 800 } });
      const data = this.albums.slice(index, index + limit).map((a) => ({ ...this.album(a), artist: undefined }));
      const next = index + limit < this.albums.length ? `https://api.deezer.com/artist/119/albums?index=${index + limit}` : undefined;
      return json({ data, total: this.albums.length, ...(next ? { next } : {}) });
    }
    const albumTracks = /^\/album\/(\d+)\/tracks$/.exec(path);
    if (albumTracks) {
      const album = this.albums.find((a) => String(a.id) === albumTracks[1]);
      if (!album) return json({ error: { type: 'DataException', message: 'no data', code: 800 } });
      const all = Array.from({ length: album.nb_tracks }, (_, i) => ({
        title: `Track ${i + 1}`,
        title_short: `Track ${i + 1}`,
        duration: i === 1 && album.id === 301 ? 0 : 200 + i,
        track_position: (i % 65) + 1,
        disk_number: Math.floor(i / 65) + 1,
        artist: { name: i === 0 ? 'Metallica feat. Guest' : 'Metallica' },
      }));
      const data = all.slice(index, index + limit);
      const next = index + limit < all.length ? `https://api.deezer.com/album/${album.id}/tracks?index=${index + limit}` : undefined;
      return json({ data, total: all.length, ...(next ? { next } : {}) });
    }
    const albumDetails = /^\/album\/(\d+)$/.exec(path);
    if (albumDetails) {
      const album = this.albums.find((a) => String(a.id) === albumDetails[1]);
      if (!album) return json({ error: { type: 'DataException', message: 'no data', code: 800 } });
      return json({
        ...this.album(album),
        duration: 3285,
        link: `https://www.deezer.com/album/${album.id}`,
        cover_big: 'https://e-cdns-images.dzcdn.net/big.jpg',
      });
    }
    return json({ error: { type: 'DataException', message: 'no data', code: 800 } });
  };

  private album(a: (typeof this.albums)[number]): unknown {
    return {
      id: a.id,
      title: a.title,
      record_type: a.record_type,
      release_date: a.release_date,
      nb_tracks: a.nb_tracks,
      cover_medium: `https://e-cdns-images.dzcdn.net/${a.id}.jpg`,
      artist: { name: a.artist },
    };
  }

  private searchTracks(q: string): Response {
    const catalogue = [
      {
        title: 'Nothing Else Matters (Remastered 2021)',
        title_short: 'Nothing Else Matters',
        duration: 389,
        artist: { name: 'Metallica' },
        album: {
          title: 'Metallica (Remastered 2021)',
          cover_medium: 'https://e-cdns-images.dzcdn.net/m.jpg',
          cover_big: 'https://e-cdns-images.dzcdn.net/b.jpg',
        },
      },
      { title: 'Nothing Else Matters', title_short: 'Nothing Else Matters', duration: 388, artist: { name: 'Metallica' }, album: { title: 'Metallica' } },
      { title: 'Nothing Else Matters', duration: 300, artist: { name: 'Apocalyptica' }, album: { title: 'Plays Metallica' } },
    ];
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const data = catalogue.filter((t) => terms.every((term) => `${t.artist.name} ${t.title}`.toLowerCase().includes(term)));
    return json({ data, total: data.length });
  }
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}
