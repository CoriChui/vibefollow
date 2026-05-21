/**
 * VoiceCampaignModal — full-screen overlay that drives the voice
 * campaign state machine: capture → transcribing → parsing →
 * confirmation → success.
 *
 * Used by the dashboard's HeroVoiceCard. The modal owns the
 * transcript + proposal + result state so the inner components
 * (VoiceCapture, VoiceCampaignConfirmationCard, success card)
 * stay focused on one stage each.
 */

import { useCallback, useState } from 'react';
import { Link } from 'react-router';
import { VoiceCapture } from './voice-capture';
import { VoiceCampaignConfirmationCard } from './voice-campaign-confirmation-card';
import {
  parseVoiceCampaign,
  type VoiceCampaignFireResult,
  type VoiceCampaignProposal,
} from '@/lib/voice-campaign-client';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { useChatLauncher } from '@/lib/chat-launcher';

type Stage =
  | { kind: 'capture' }
  | { kind: 'parsing'; transcript: string }
  | { kind: 'parse_error'; transcript: string; message: string }
  | { kind: 'confirm'; transcript: string; proposal: VoiceCampaignProposal }
  | { kind: 'success'; result: VoiceCampaignFireResult };

interface Props {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function VoiceCampaignModal({ projectId, open, onOpenChange }: Props) {
  const [stage, setStage] = useState<Stage>({ kind: 'capture' });
  const { submit, openChat } = useChatLauncher();

  const reset = useCallback(() => setStage({ kind: 'capture' }), []);

  const handleTranscript = useCallback(
    async (text: string) => {
      setStage({ kind: 'parsing', transcript: text });
      try {
        const proposal = await parseVoiceCampaign(projectId, text);
        if (proposal.confidence < 0.4) {
          setStage({
            kind: 'parse_error',
            transcript: text,
            message:
              'The AI’s confidence is too low to act on this — try recording again with more detail, or type what you want instead.',
          });
          return;
        }
        setStage({ kind: 'confirm', transcript: text, proposal });
      } catch (err) {
        setStage({
          kind: 'parse_error',
          transcript: text,
          message: err instanceof Error ? err.message : 'Parsing failed.',
        });
      }
    },
    [projectId],
  );

  const handleClose = useCallback(() => {
    onOpenChange(false);
    // Defer reset to next tick so the close animation doesn't visibly
    // swap stages mid-fade.
    setTimeout(reset, 200);
  }, [onOpenChange, reset]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) handleClose();
      }}
    >
      <DialogContent
        className="max-w-[720px] p-6 md:p-8"
        mobileVariant="fullscreen"
        aria-label="Voice campaign"
      >
        <DialogTitle className="sr-only">Voice campaign</DialogTitle>
        <DialogDescription className="sr-only">
          Record a short prompt and the AI will draft an email campaign.
        </DialogDescription>

        {stage.kind === 'capture' && (
          <div className="space-y-6">
            <header className="text-center space-y-2">
              <Eyebrow tone="rust" prefix="arrow">
                Voice a campaign
              </Eyebrow>
              <h2 className="font-serif font-black text-[32px] tracking-[-0.02em] text-charcoal">
                Tell me who to email and what to say.
              </h2>
              <p className="text-[13px] text-charcoal-soft">
                Up to 60 seconds. The AI will pick the audience and draft the steps for you to
                review.
              </p>
            </header>
            <VoiceCapture onTranscript={handleTranscript} onCancel={handleClose} />
          </div>
        )}

        {stage.kind === 'parsing' && (
          <Card variant="paper" className="p-6 text-center space-y-3">
            <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft">
              Understanding your request…
            </div>
            <p className="text-sm text-charcoal italic">“{stage.transcript}”</p>
            <div className="w-8 h-8 mx-auto rounded-full border-[1.5px] border-charcoal animate-mic-breathe" />
          </Card>
        )}

        {stage.kind === 'parse_error' && (
          <Card variant="paper" className="p-6 space-y-4 border-rust/40 bg-rust/[0.04]">
            <Eyebrow tone="rust" prefix="arrow">
              Not a campaign brief
            </Eyebrow>
            <p className="text-sm text-charcoal" role="alert">
              That sounded more like a question than a campaign. Send it to the assistant chat
              instead, or try again with a who-to-email + what-to-say prompt.
            </p>
            <p className="text-[13px] text-charcoal-soft italic">“{stage.transcript}”</p>
            <div className="flex flex-col sm:flex-row gap-3 sm:justify-end">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 rounded-pill text-sm font-mono uppercase tracking-[0.12em] text-charcoal-soft hover:text-charcoal transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={reset}
                className="px-4 py-2 border-[1.5px] border-charcoal bg-paper text-charcoal rounded-pill text-sm font-mono uppercase tracking-[0.12em] hover:bg-cream-warm transition-colors"
              >
                Try again
              </button>
              <button
                type="button"
                onClick={() => {
                  const text = stage.kind === 'parse_error' ? stage.transcript : '';
                  handleClose();
                  // Defer the submit so the modal-close animation gets to
                  // dismount before the chat dock expands.
                  setTimeout(() => {
                    openChat();
                    void submit(text);
                  }, 220);
                }}
                className="px-4 py-2 border-[1.5px] border-charcoal bg-charcoal text-cream rounded-pill text-sm font-mono uppercase tracking-[0.12em] hover:bg-charcoal/90 transition-colors"
              >
                Send to assistant →
              </button>
            </div>
          </Card>
        )}

        {stage.kind === 'confirm' && (
          <VoiceCampaignConfirmationCard
            projectId={projectId}
            transcript={stage.transcript}
            proposal={stage.proposal}
            onComplete={(result) => setStage({ kind: 'success', result })}
            onRetry={reset}
            onCancel={handleClose}
          />
        )}

        {stage.kind === 'success' && (
          <Card variant="paper" className="p-6 md:p-7 space-y-5 border-teal-deep/40 bg-teal/[0.06]">
            <header className="space-y-2">
              <Eyebrow tone="teal" prefix="rule">
                You’re live
              </Eyebrow>
              <h3 className="font-serif font-black text-[26px] tracking-[-0.02em] text-charcoal">
                <span aria-hidden="true" className="text-teal-deep mr-2">
                  ✓
                </span>
                {stage.result.status === 'fired'
                  ? `${stage.result.draftsCreated} drafts queued.`
                  : 'Sequence saved.'}
              </h3>
              <p className="text-[13px] text-charcoal-soft">{stage.result.note}</p>
            </header>
            <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-end pt-3 border-t-[1px] border-line">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 rounded-pill text-sm font-mono uppercase tracking-[0.12em] text-charcoal-soft hover:text-charcoal transition-colors"
              >
                Done
              </button>
              <Link
                to="/projects/queue?status=pending"
                onClick={handleClose}
                className="px-5 py-3 border-[1.5px] border-charcoal bg-charcoal text-cream rounded-pill text-sm font-mono uppercase tracking-[0.12em] hover:bg-charcoal/90 transition-colors text-center no-underline"
              >
                View pending drafts →
              </Link>
            </div>
          </Card>
        )}
      </DialogContent>
    </Dialog>
  );
}
