import { useEffect } from 'react';
import { AppState } from 'react-native';
import { LensDocuments } from '../../modules/documents';
import { readNetworkState } from '../features/documents/services/device-state-reader';
import { ChatQueueRunner } from '../features/chat/services/chat-queue-runner';
import type { ChatTurn } from '../features/chat/types/chat.types';
import type { LocalFeatures } from './local-feature-runtime';

interface QueueOnline {
  capabilities(): Promise<{ chat: boolean; ragAnswer: boolean; privateChat?: boolean; disclosureVersion?: string; provider: { blocked: boolean; id?: string } | null }>;
  rag: { canAsk(documentId: string, version: number, pages?: readonly number[]): Promise<boolean> };
}

/** Sends only explicitly approved turns; never probes/sends while backgrounded or offline. */
export function useForegroundChatQueue(features: Pick<LocalFeatures, 'chat' | 'isCurrent' | 'onStop'> | null, online: QueueOnline | null | undefined) {
  useEffect(() => {
    if (!features || !online) return;
    let active = true;
    const ready = () => active && features.isCurrent() && AppState.currentState === 'active';
    const runner = new ChatQueueRunner({ service: features.chat, now: Date.now,
      isForeground: ready,
      isOnline: () => ready() && readNetworkState(LensDocuments).connected === true,
      canSend: async (turn: ChatTurn) => {
        const capabilities = await online.capabilities();
        if (!ready() || !capabilities.chat || !capabilities.provider || capabilities.provider.blocked) return false;
        if ((turn.approval?.dataClass ?? 'private') === 'private' && capabilities.privateChat !== true) return false;
        if (turn.approval?.providerId && turn.approval.providerId !== capabilities.provider.id) return false;
        if (turn.approval?.disclosureVersion && turn.approval.disclosureVersion !== capabilities.disclosureVersion) return false;
        return !turn.rag || capabilities.ragAnswer && await online.rag.canAsk(turn.rag.documentId, turn.rag.version, turn.rag.pages);
      },
    });
    const run = () => { if (ready()) void runner.run().catch(() => undefined); };
    const interval = setInterval(run, 15_000);
    const state = AppState.addEventListener('change', value => {
      if (value === 'active') run(); else features.chat.cancel();
    });
    const unsubscribe = features.chat.subscribe(run);
    const stop = features.onStop(() => { active = false; runner.stop(); features.chat.cancel(); });
    run();
    return () => {
      active = false; runner.stop(); clearInterval(interval); state.remove(); unsubscribe(); stop();
    };
  }, [features, online]);
}
