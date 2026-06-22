import { useState, useRef, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { EventChips } from '@/components/demo/event-chips';
import { InboxEmail } from '@/components/demo/inbox-email';
import { InsightPanel } from '@/components/demo/insight-panel';
import { ReasoningPanel } from '@/components/demo/reasoning-panel';
import { startDemo, describeDemo, generateDemo, DemoApiError } from '@/lib/demo-client';
import type { DemoEvent, DemoProductContext, DemoEmail, DemoInsights } from '@/lib/demo-client';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const APP_REGISTER_URL = 'https://app.vibefollow.com/auth/register';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Phase = 'gate' | 'describing' | 'events' | 'generating' | 'result';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function parseUtm(): Record<string, string> {
  const params = new URLSearchParams(window.location.search);
  const utm: Record<string, string> = {};
  for (const [key, value] of params.entries()) {
    if (key.startsWith('utm_')) utm[key] = value;
  }
  return utm;
}

function friendlyError(err: unknown): string {
  if (err instanceof DemoApiError) {
    if (err.status === 401) return 'Session expired. Please refresh the page and try again.';
    if (err.status === 429) return "You've hit our rate limit. Please wait a moment and try again.";
    if (err.status === 502 || err.status === 503)
      return 'The demo service is temporarily unavailable. Please try again in a few seconds.';
    return err.message;
  }
  if (err instanceof Error) return err.message;
  return 'Something went wrong. Please try again.';
}

// ---------------------------------------------------------------------------
// DemoPage
// ---------------------------------------------------------------------------

export function DemoPage() {
  const [phase, setPhase] = useState<Phase>('gate');
  const [error, setError] = useState<string | null>(null);

  // Loading state for the gate form while the fetch is in-flight
  const [gateLoading, setGateLoading] = useState(false);

  // Gate fields
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [productUrl, setProductUrl] = useState('');

  // Describe fields
  const [description, setDescription] = useState('');

  // Session state
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [productContext, setProductContext] = useState<DemoProductContext | null>(null);
  const [events, setEvents] = useState<DemoEvent[]>([]);
  const [selectedEventKey, setSelectedEventKey] = useState<string | null>(null);

  // Result state
  const [demoEmail, setDemoEmail] = useState<DemoEmail | null>(null);
  const [insights, setInsights] = useState<DemoInsights | null>(null);

  // Loading state for describeDemo in-flight
  const [describeLoading, setDescribeLoading] = useState(false);

  // Abort controller for active SSE stream
  const abortRef = useRef<AbortController | null>(null);

  // Cleanup SSE on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // ---------------------------------------------------------------------------
  // Gate → start
  // ---------------------------------------------------------------------------

  async function handleStart() {
    setError(null);
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    const trimmedUrl = productUrl.trim();
    if (!trimmedUrl) {
      setError('Please enter your product URL.');
      return;
    }

    setGateLoading(true);
    const utm = parseUtm();

    let result;
    try {
      result = await startDemo({
        productUrl: trimmedUrl,
        ...(trimmedEmail ? { email: trimmedEmail } : {}),
        ...(trimmedName ? { name: trimmedName } : {}),
        utm: Object.keys(utm).length > 0 ? utm : undefined,
      });
    } catch (err) {
      setError(friendlyError(err));
      setGateLoading(false);
      return;
    }

    setGateLoading(false);
    setSessionId(result.demoSessionId);

    if (result.needsDescription) {
      setPhase('describing');
    } else {
      setProductContext(result.productContext);
      setEvents(result.events);
      pickDefaultEvent(result.events);
      setPhase('events');
    }
  }

  // ---------------------------------------------------------------------------
  // Describe → context
  // ---------------------------------------------------------------------------

  async function handleDescribe() {
    setError(null);
    if (!sessionId) return;
    const trimmedDesc = description.trim();
    if (!trimmedDesc) {
      setError('Please describe your product briefly.');
      return;
    }

    setDescribeLoading(true);
    let result;
    try {
      result = await describeDemo({
        demoSessionId: sessionId,
        productUrl: productUrl.trim(),
        description: trimmedDesc,
      });
    } catch (err) {
      setError(friendlyError(err));
      setDescribeLoading(false);
      return;
    }

    setDescribeLoading(false);
    setProductContext(result.productContext);
    setEvents(result.events);
    pickDefaultEvent(result.events);
    setPhase('events');
  }

  function pickDefaultEvent(evts: DemoEvent[]) {
    const nonWelcome = evts.find((e) => e.triggerRule !== 'welcome');
    setSelectedEventKey((nonWelcome ?? evts[0])?.key ?? null);
  }

  // ---------------------------------------------------------------------------
  // Generate
  // ---------------------------------------------------------------------------

  function handleGenerate(overrideEventKey?: string) {
    if (!sessionId || !productContext) return;
    const key = overrideEventKey ?? selectedEventKey;
    const selectedEvent = events.find((e) => e.key === key);
    if (!selectedEvent) return;

    // Cancel any previous stream
    abortRef.current?.abort();

    setDemoEmail(null);
    setInsights(null);
    setError(null);
    setPhase('generating');

    const ac = generateDemo(
      { demoSessionId: sessionId, event: selectedEvent, productContext },
      {
        onEmail: (em) => setDemoEmail(em),
        onInsights: (ins) => setInsights(ins),
        onError: (msg) => {
          setError(msg);
          setPhase('result');
        },
        onDone: () => setPhase('result'),
      },
    );
    abortRef.current = ac;
  }

  // ---------------------------------------------------------------------------
  // Event chip selection
  // ---------------------------------------------------------------------------

  function handleSelectEvent(key: string) {
    setSelectedEventKey(key);
  }

  function handleChangeEvents(next: DemoEvent[]) {
    setEvents(next);
    // If selected key was removed, pick first remaining
    if (!next.find((e) => e.key === selectedEventKey)) {
      setSelectedEventKey(next[0]?.key ?? null);
    }
  }

  // ---------------------------------------------------------------------------
  // Render helpers (none needed — state is direct)
  // ---------------------------------------------------------------------------

  return (
    <div className="min-h-screen bg-paper flex flex-col">
      {/* Minimal header */}
      <header className="border-b border-charcoal/15 px-6 py-4 flex items-center justify-between">
        <span className="font-semibold text-charcoal text-base tracking-tight">Vibefollow</span>
        <Button variant="outline" size="sm" asChild>
          <a href={APP_REGISTER_URL}>Get started free</a>
        </Button>
      </header>

      <main className="flex-1 flex flex-col items-center px-4 py-10 sm:py-14">
        <div className="w-full max-w-xl space-y-8">
          {/* Hero copy */}
          <div className="space-y-2">
            <h1 className="text-2xl sm:text-3xl font-bold text-charcoal leading-tight">
              See the email your users should have received
            </h1>
            <p className="text-charcoal/60 text-base">
              Enter your SaaS URL and we'll generate a personalised lifecycle email in seconds — no
              sign-up required.
            </p>
            <p className="text-xs text-charcoal/50">
              For products with a free trial or freemium — where signups don't always turn into
              paying users.
            </p>
          </div>

          {/* ----------------------------------------------------------------
              Phase: gate — email + URL form
          ----------------------------------------------------------------- */}
          {(phase === 'gate' || phase === 'describing') && (
            <section
              aria-label="Demo setup"
              className="space-y-5 rounded-card border-[1.5px] border-charcoal bg-cream p-6"
            >
              {phase === 'gate' && (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="demo-url">Your product URL</Label>
                    <Input
                      id="demo-url"
                      type="url"
                      placeholder="https://yourproduct.com"
                      value={productUrl}
                      onChange={(e) => setProductUrl(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleStart();
                      }}
                      aria-describedby={error ? 'demo-error' : undefined}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="demo-name">Your name (optional)</Label>
                    <Input
                      id="demo-name"
                      type="text"
                      placeholder="Alex Smith"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleStart();
                      }}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="demo-email">Your work email (optional)</Label>
                    <Input
                      id="demo-email"
                      type="email"
                      placeholder="you@company.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleStart();
                      }}
                    />
                  </div>
                </>
              )}

              {phase === 'describing' && (
                <>
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-charcoal">
                      We couldn't automatically read your product page.
                    </p>
                    <p className="text-xs text-charcoal-soft">
                      Briefly describe what your product does so we can personalise the demo.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="demo-description">Product description</Label>
                    <Input
                      id="demo-description"
                      type="text"
                      placeholder="e.g. A project management tool for remote engineering teams"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleDescribe();
                      }}
                      aria-describedby={error ? 'demo-error' : undefined}
                    />
                  </div>
                </>
              )}

              {error && (
                <p id="demo-error" role="alert" className="text-sm text-rust">
                  {error}
                </p>
              )}

              <Button
                variant="primary"
                size="touch"
                className="w-full"
                disabled={gateLoading || describeLoading}
                onClick={phase === 'gate' ? () => void handleStart() : () => void handleDescribe()}
              >
                {gateLoading || describeLoading ? (
                  <span className="flex items-center gap-2">
                    <Spinner size="sm" /> Analysing your product…
                  </span>
                ) : phase === 'gate' ? (
                  'Generate my demo email →'
                ) : (
                  'Continue →'
                )}
              </Button>
            </section>
          )}

          {/* ----------------------------------------------------------------
              Phase: events — event chip picker + generate button
          ----------------------------------------------------------------- */}
          {(phase === 'events' || phase === 'generating' || phase === 'result') &&
            productContext && (
              <section aria-label="Pick an event" className="space-y-4">
                <div>
                  <p className="text-sm font-semibold text-charcoal mb-0.5">
                    What did the user just do?
                  </p>
                  <p className="text-xs text-charcoal-soft">
                    (signed up, abandoned checkout, went quiet…) Pick one and we'll write the email.
                  </p>
                </div>

                <EventChips
                  events={events}
                  selected={selectedEventKey}
                  onSelect={handleSelectEvent}
                  onChange={handleChangeEvents}
                />

                {phase === 'events' && (
                  <Button
                    variant="orange"
                    size="touch"
                    className="w-full"
                    disabled={!selectedEventKey}
                    onClick={() => handleGenerate()}
                  >
                    Generate email →
                  </Button>
                )}

                {error && (
                  <p role="alert" className="text-sm text-rust">
                    {error}
                  </p>
                )}
              </section>
            )}

          {/* ----------------------------------------------------------------
              Phase: generating — skeleton / loading state
          ----------------------------------------------------------------- */}
          {phase === 'generating' && (
            <section
              aria-label="Generating email"
              className="flex flex-col items-center gap-4 py-8"
            >
              <Spinner size="md" />
              <p className="text-sm text-charcoal-soft">Writing your personalised email…</p>
            </section>
          )}

          {/* ----------------------------------------------------------------
              Phase: result — show email + insights
          ----------------------------------------------------------------- */}
          {phase === 'result' && demoEmail && productContext && (
            <section aria-label="Generated email" className="space-y-4">
              {insights && <InsightPanel insights={insights} />}

              {demoEmail.reasoning && <ReasoningPanel reasoning={demoEmail.reasoning} />}

              <InboxEmail
                email={demoEmail}
                productContext={productContext}
                senderName={name.trim() || undefined}
                senderEmail={email.trim() || undefined}
              />

              {/* Regenerate / switch chip buttons */}
              <div className="flex flex-wrap gap-3">
                <Button variant="outline" size="default" onClick={() => handleGenerate()}>
                  Regenerate →
                </Button>
                <Button variant="ghost" size="default" onClick={() => setPhase('events')}>
                  Try a different event
                </Button>
              </div>
            </section>
          )}

          {/* ----------------------------------------------------------------
              CTA — always visible after result
          ----------------------------------------------------------------- */}
          {phase === 'result' && (
            <section
              aria-label="Sign-up call to action"
              className="rounded-card border-[1.5px] border-charcoal bg-charcoal text-cream p-6 space-y-3"
            >
              <p className="text-base font-semibold">Ready to run this on your real users?</p>
              <p className="text-sm text-cream/70">
                Connect your product in minutes. Vibefollow handles segmentation, timing, and
                personalisation automatically.
              </p>
              <Button variant="orange" size="touch" asChild>
                <a
                  href={(() => {
                    const q = new URLSearchParams();
                    if (email.trim()) q.set('email', email.trim());
                    if (name.trim()) q.set('name', name.trim());
                    const qs = q.toString();
                    return qs ? `${APP_REGISTER_URL}?${qs}` : APP_REGISTER_URL;
                  })()}
                >
                  Run this on your real users →
                </a>
              </Button>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
