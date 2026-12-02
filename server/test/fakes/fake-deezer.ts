/** In-memory stand-in for https://api.deezer.com/search/track. */
export class FakeDeezer {
  readonly queries: string[] = [];
  failWith: 'quota' | 'network' | null = null;

  readonly fetch: typeof fetch = async (input) => {
    const url = new URL(String(input));
    if (this.failWith === 'network') throw new TypeError('fetch failed');
    const q = url.searchParams.get('q') ?? '';
    this.queries.push(q);
    if (this.failWith === 'quota') return json({ error: { type: 'Exception', message: 'Quota limit exceeded', code: 4 } });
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
  };
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}
