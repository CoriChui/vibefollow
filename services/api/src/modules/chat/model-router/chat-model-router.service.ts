import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';

export interface ModelResolution {
  model: string;
  switched: boolean;
  from?: string;
}

/**
 * ChatModelRouterService
 *
 * Stateless service that resolves which Anthropic model to use for a given
 * chat turn. Defaults to Haiku (fast, cheap) and promotes to Sonnet when the
 * orchestrator determines that a write tool may be invoked.
 *
 * The caller (ChatOrchestrator) owns the per-session current model state and
 * passes it via opts. This service is purely functional — no side effects.
 */
@Injectable()
export class ChatModelRouterService {
  private readonly haiku: string;
  private readonly sonnet: string;

  constructor(private readonly config: ConfigService<Env, true>) {
    this.haiku = this.config.getOrThrow<string>('ANTHROPIC_CHAT_MODEL');
    this.sonnet = this.config.getOrThrow<string>('ANTHROPIC_CHAT_MODEL_SONNET');
  }

  /**
   * Decides which model to use for a given turn based on whether write tools
   * may be invoked. Promotes to Sonnet on first detected write-tool need.
   *
   * @param opts.willInvokeWriteTools - true if the orchestrator believes this turn
   *   needs a write tool (heuristic OR observation of prior tool_use blocks in conversation)
   * @param opts.currentModel - the model currently active for this session
   *   (defaults to Haiku if not provided)
   */
  resolveModel(opts: { willInvokeWriteTools: boolean; currentModel?: string }): ModelResolution {
    const previous = opts.currentModel ?? this.haiku;

    if (opts.willInvokeWriteTools) {
      const switched = previous !== this.sonnet;
      return { model: this.sonnet, switched, from: switched ? previous : undefined };
    }

    return { model: previous, switched: false };
  }

  /**
   * Returns true if the given model id is the promoted (Sonnet) model.
   */
  isPromoted(model: string): boolean {
    return model === this.sonnet;
  }

  get haikuModel(): string {
    return this.haiku;
  }

  get sonnetModel(): string {
    return this.sonnet;
  }
}
