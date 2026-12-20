import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage, type AdminClient, type Page } from '../api/client';
import { createResource } from './resource';

/** One in-flight read per resource; ignore late responses after navigation/unmount. */
export function useRemote<T>(client: AdminClient, path: string) {
  const resource = useMemo(() => createResource(() => client.get<T>(path), errorMessage), [client, path]);
  const [record, setRecord] = useState({ resource, snapshot: resource.snapshot() });
  useEffect(() => {
    const unsubscribe = resource.subscribe(() => setRecord({ resource, snapshot: resource.snapshot() }));
    resource.activate(); void resource.reload();
    return () => { unsubscribe(); resource.dispose(); };
  }, [resource]);
  return { ...(record.resource === resource ? record.snapshot : resource.snapshot()), reload: resource.reload, reloadFresh: resource.reloadFresh };
}

export function usePages<T extends { id: string }>(client: AdminClient, path: string) {
  const remote = useRemote<Page<T>>(client, path);
  const [extra, setExtra] = useState<{ base: Page<T> | null; items: T[]; next: string | null }>({ base: null, items: [], next: null });
  const [moreBusy, setMoreBusy] = useState(false), [moreError, setMoreError] = useState('');
  const generation = useRef(0), busy = useRef(false);
  useEffect(() => { generation.current++; busy.current = false; setMoreBusy(false); setMoreError(''); return () => { generation.current++; }; }, [path, remote.data]);
  const current = extra.base === remote.data && !!remote.data;
  const items = current ? extra.items : remote.data?.items ?? [], next = current ? extra.next : remote.data?.next;
  const more = async () => {
    if (!next || busy.current || remote.loading) return;
    busy.current = true; setMoreBusy(true); setMoreError(''); const version = generation.current;
    try {
      const page = await client.get<Page<T>>(path + (path.includes('?') ? '&' : '?') + 'before=' + encodeURIComponent(next));
      if (version === generation.current) setExtra({ base: remote.data, items: [...new Map([...items, ...page.items].map(item => [item.id, item])).values()], next: page.next });
    } catch (error) { if (version === generation.current) setMoreError(errorMessage(error)); }
    finally { if (version === generation.current) { busy.current = false; setMoreBusy(false); } }
  };
  return { ...remote, items, next, more, moreBusy, moreError };
}
