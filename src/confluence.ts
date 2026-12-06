import api, { route } from '@forge/api';

export interface PublishedPage {
  id: string;
  title: string;
  url: string;
}

/** Create a Confluence page as the user. Their own Confluence permissions apply. */
export async function createPage(spaceKey: string, title: string, storageBody: string): Promise<PublishedPage> {
  const spaces = await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?keys=${spaceKey}`, {
    headers: { Accept: 'application/json' },
  });
  if (!spaces.ok) throw new Error(`Could not look up space ${spaceKey} (${spaces.status}).`);
  const { results } = (await spaces.json()) as { results: { id: string }[] };
  if (!results?.length) throw new Error(`No Confluence space with key ${spaceKey}, or you cannot see it.`);

  const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      spaceId: results[0].id,
      status: 'current',
      title,
      body: { representation: 'storage', value: storageBody },
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    if (res.status === 400 && /already exists/i.test(text)) throw new Error(`A page called "${title}" already exists in ${spaceKey}. Pick a different title.`);
    throw new Error(`Confluence did not create the page (${res.status}).`);
  }
  const page = (await res.json()) as { id: string; title: string; _links?: { base?: string; webui?: string } };
  const url = page._links?.webui ? `${page._links.base ?? ''}${page._links.webui}` : '';
  return { id: page.id, title: page.title, url };
}
