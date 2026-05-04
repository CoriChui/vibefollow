import { createContext, useCallback, useContext, useState } from 'react';

export type ChatPageContext =
  | { kind: 'none' }
  | { kind: 'queue'; filter?: { lifecycleStage?: string; sort?: string } }
  | { kind: 'user_detail'; userId: string; lifecycle?: string }
  | { kind: 'reply_detail'; replyId: string }
  | { kind: 'analytics' }
  | { kind: 'settings' };

interface ChatContextValue {
  context: ChatPageContext;
  setContext: (ctx: ChatPageContext) => void;
}

const ChatContext = createContext<ChatContextValue | null>(null);

export function ChatContextProvider({ children }: { children: React.ReactNode }) {
  const [context, setContextState] = useState<ChatPageContext>({ kind: 'none' });

  const setContext = useCallback((ctx: ChatPageContext) => {
    setContextState(ctx);
  }, []);

  return <ChatContext.Provider value={{ context, setContext }}>{children}</ChatContext.Provider>;
}

export function useChatContext(): [ChatPageContext, (ctx: ChatPageContext) => void] {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error('useChatContext must be used within ChatContextProvider');
  return [ctx.context, ctx.setContext];
}
