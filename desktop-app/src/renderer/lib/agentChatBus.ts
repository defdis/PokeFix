/**
 * Tiny renderer-side bus so other components (the annotator bar plane button)
 * can push a prompt into the ACP chat panel without prop drilling or IPC.
 * The chat panel owns the only ACP session; it subscribes on mount.
 */
export interface AgentChatAttachment {
  name: string;
  mimeType: string;
  /** base64, without data: prefix */
  data: string;
}

export type AgentChatEvent =
  {type: 'send'; text: string} | {type: 'attach'; attachments: AgentChatAttachment[]};

type Listener = (event: AgentChatEvent) => void;

const listeners = new Set<Listener>();

export const emitAgentChatSend = (text: string): void => {
  const event: AgentChatEvent = {type: 'send', text};
  listeners.forEach((listener) => listener(event));
};

export const emitAgentChatAttach = (attachments: AgentChatAttachment[]): void => {
  if (attachments.length === 0) {
    return;
  }
  const event: AgentChatEvent = {type: 'attach', attachments};
  listeners.forEach((listener) => listener(event));
};

export const subscribeAgentChat = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
