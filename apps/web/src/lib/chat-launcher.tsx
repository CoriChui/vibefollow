import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

/**
 * Signature for the registered chat submit handler. The `<ChatSlideOver>`
 * owns the session + `useChatStream` state and registers itself here so
 * the `<MobileChatDock>` (which lives outside the sheet tree) can fire
 * messages into the same session without duplicating session-creation
 * logic. Returns a promise so callers can await completion before
 * clearing the dock's local draft state.
 */
export type ChatSubmitHandler = (text: string) => Promise<void> | void;

interface ChatLauncherValue {
  open: boolean;
  setOpen: (next: boolean) => void;
  toggle: () => void;
  openChat: () => void;
  /**
   * Register the chat submit handler. Called by `<ChatSlideOver>` on mount
   * and `null` on unmount so the dock doesn't fire into a torn-down
   * handler. Stored in a ref so registrations don't trigger renders.
   */
  registerSubmit: (handler: ChatSubmitHandler | null) => void;
  /**
   * Submit a chat message from anywhere in the app (e.g. the mobile
   * dock). Opens the chat sheet AND forwards the text to the registered
   * handler. If no handler is registered yet, the call is a no-op so
   * early calls during mount don't crash.
   */
  submit: ChatSubmitHandler;
}

const ChatLauncherContext = createContext<ChatLauncherValue | null>(null);

/**
 * Owns the open/close state of the chat slide-over so any descendant
 * (e.g. the dashboard header pill, the ⌘K hook, the mobile dock) can
 * toggle it without prop-drilling through the router.
 *
 * Also brokers a single chat-submit handler between the surface that
 * owns the `useChatStream` state (`<ChatSlideOver>`) and the surface
 * that captures the founder's input (`<MobileChatDock>` at <md). The
 * dock fires `submit(text)` — this provider opens the sheet then
 * forwards to whatever handler the sheet has registered.
 */
export function ChatLauncherProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((prev) => !prev), []);
  const openChat = useCallback(() => setOpen(true), []);

  const submitRef = useRef<ChatSubmitHandler | null>(null);
  const registerSubmit = useCallback((handler: ChatSubmitHandler | null) => {
    submitRef.current = handler;
  }, []);

  const submit = useCallback<ChatSubmitHandler>(async (text: string) => {
    // Opening before invoking the handler ensures the sheet is visible
    // in time for the assistant turn to start streaming into it.
    setOpen(true);
    const handler = submitRef.current;
    if (!handler) return;
    await handler(text);
  }, []);

  const value = useMemo<ChatLauncherValue>(
    () => ({ open, setOpen, toggle, openChat, registerSubmit, submit }),
    [open, toggle, openChat, registerSubmit, submit],
  );

  return <ChatLauncherContext.Provider value={value}>{children}</ChatLauncherContext.Provider>;
}

export function useChatLauncher(): ChatLauncherValue {
  const ctx = useContext(ChatLauncherContext);
  if (!ctx) throw new Error('useChatLauncher must be used within ChatLauncherProvider');
  return ctx;
}
