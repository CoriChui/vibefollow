import { createContext, useCallback, useContext, useMemo, useState } from 'react';

interface ChatLauncherValue {
  open: boolean;
  setOpen: (next: boolean) => void;
  toggle: () => void;
  openChat: () => void;
}

const ChatLauncherContext = createContext<ChatLauncherValue | null>(null);

/**
 * Owns the open/close state of the chat slide-over so any descendant
 * (e.g. the dashboard header pill, ⌘K hook) can toggle it without
 * prop-drilling through the router.
 */
export function ChatLauncherProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((prev) => !prev), []);
  const openChat = useCallback(() => setOpen(true), []);

  const value = useMemo<ChatLauncherValue>(
    () => ({ open, setOpen, toggle, openChat }),
    [open, toggle, openChat],
  );

  return <ChatLauncherContext.Provider value={value}>{children}</ChatLauncherContext.Provider>;
}

export function useChatLauncher(): ChatLauncherValue {
  const ctx = useContext(ChatLauncherContext);
  if (!ctx) throw new Error('useChatLauncher must be used within ChatLauncherProvider');
  return ctx;
}
