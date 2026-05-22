import { Navigate, Outlet } from 'react-router';
import { useAuth } from '../lib/auth-context';
import { useChatLauncher } from '../lib/chat-launcher';
import { useIsBelow } from '../lib/viewport';
import { ChatSlideOver } from '../components/chat/ChatSlideOver';
import { ExpandingChatDock } from '../components/chat/expanding-chat-dock';
import { PageSpinner } from '../components/ui/spinner';

export function Protected() {
  const { status } = useAuth();
  const { open, setOpen } = useChatLauncher();
  const isMobile = useIsBelow('md');

  if (status === 'loading') {
    return <PageSpinner />;
  }

  if (status === 'guest') {
    return <Navigate to="/auth/login" replace />;
  }

  return (
    <>
      <Outlet />
      {isMobile ? <ChatSlideOver open={open} onOpenChange={setOpen} /> : <ExpandingChatDock />}
    </>
  );
}
