import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { ChatContextProvider, useChatContext, type ChatPageContext } from './chat-context';

// Helper: a component that registers a context on mount and clears on unmount
function ContextRegistrar({ ctx }: { ctx: ChatPageContext }) {
  const [, setContext] = useChatContext();
  useEffect(() => {
    setContext(ctx);
    return () => setContext({ kind: 'none' });
  }, [ctx, setContext]);
  return null;
}

// Helper: displays the current context kind
function ContextDisplay() {
  const [ctx] = useChatContext();
  return <span data-testid="kind">{ctx.kind}</span>;
}

describe('ChatContextProvider', () => {
  it('starts with kind=none', () => {
    render(
      <ChatContextProvider>
        <ContextDisplay />
      </ChatContextProvider>,
    );
    expect(screen.getByTestId('kind').textContent).toBe('none');
  });

  it('latest registration wins', () => {
    render(
      <ChatContextProvider>
        <ContextRegistrar ctx={{ kind: 'analytics' }} />
        <ContextRegistrar ctx={{ kind: 'settings' }} />
        <ContextDisplay />
      </ChatContextProvider>,
    );
    // settings registration runs after analytics → settings wins
    expect(screen.getByTestId('kind').textContent).toBe('settings');
  });

  it('unmounting a registrar clears context back to none', () => {
    const { rerender } = render(
      <ChatContextProvider>
        <ContextRegistrar ctx={{ kind: 'queue' }} />
        <ContextDisplay />
      </ChatContextProvider>,
    );

    expect(screen.getByTestId('kind').textContent).toBe('queue');

    // Remove the registrar
    rerender(
      <ChatContextProvider>
        <ContextDisplay />
      </ChatContextProvider>,
    );

    expect(screen.getByTestId('kind').textContent).toBe('none');
  });

  it('registers user_detail context with userId', () => {
    function UserDetailRegistrar() {
      const [, setContext] = useChatContext();
      useEffect(() => {
        setContext({ kind: 'user_detail', userId: 'abc-123' });
        return () => setContext({ kind: 'none' });
      }, [setContext]);
      return null;
    }

    function UserDetailDisplay() {
      const [ctx] = useChatContext();
      return (
        <div>
          <span data-testid="kind">{ctx.kind}</span>
          <span data-testid="userId">{ctx.kind === 'user_detail' ? ctx.userId : ''}</span>
        </div>
      );
    }

    render(
      <ChatContextProvider>
        <UserDetailRegistrar />
        <UserDetailDisplay />
      </ChatContextProvider>,
    );

    expect(screen.getByTestId('kind').textContent).toBe('user_detail');
    expect(screen.getByTestId('userId').textContent).toBe('abc-123');
  });

  it('throws when useChatContext is used outside provider', () => {
    // Suppress React error boundary output
    const consoleError = console.error;
    console.error = () => {};
    expect(() => {
      render(<ContextDisplay />);
    }).toThrow('useChatContext must be used within ChatContextProvider');
    console.error = consoleError;
  });
});
