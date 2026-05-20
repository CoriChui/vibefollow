import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Next,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Request, Response, NextFunction } from 'express';
import passport from 'passport';
import { parseEnv } from '@ai-revenue-manager/shared';
import { AuthService } from './auth.service.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { UpdateUiModeDto } from './dto/update-ui-mode.dto.js';
import { Public } from './decorators/public.decorator.js';
import { CurrentFounder } from './decorators/current-founder.decorator.js';
import { GoogleProfile } from './strategies/google.strategy.js';
import { FounderWithoutPassword } from './strategies/jwt.strategy.js';
import { ConciergeStateHelper } from '../concierge/concierge-state.helper.js';

function errMsg(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return 'unknown error';
}

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly authService: AuthService,
    private readonly conciergeState: ConciergeStateHelper,
  ) {}

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(@Body() dto: RegisterDto, @Res() res: Response) {
    const env = parseEnv(process.env);
    const result = await this.authService.registerWithPassword({
      email: dto.email,
      password: dto.password,
      name: dto.name,
    });

    res.cookie('arm_session', result.accessToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.NODE_ENV === 'production',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return res.json({ data: result });
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto, @Res() res: Response) {
    const env = parseEnv(process.env);
    const result = await this.authService.login(dto.email, dto.password);

    res.cookie('arm_session', result.accessToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.NODE_ENV === 'production',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return res.json({ data: result });
  }

  @Public()
  @Get('google')
  @UseGuards(AuthGuard('google'))
  googleAuth() {
    // Passport handles the redirect — no body needed
  }

  @Public()
  @Get('google/callback')
  googleCallback(@Req() req: Request, @Res() res: Response, @Next() next: NextFunction) {
    // Drive passport.authenticate manually so we can redirect on failure
    // (cancelled consent, denied scope, network error) instead of falling
    // through to HttpErrorFilter and rendering a raw 401 JSON blob at the
    // API origin. The frontend's /auth/login route reads ?error=oauth and
    // surfaces a soft "OAuth was cancelled" message.
    const env = parseEnv(process.env);
    const failRedirect = `${env.FRONTEND_URL}/auth/login?error=oauth`;

    const handler = passport.authenticate(
      'google',
      { session: false },
      (err: unknown, profile: GoogleProfile | false) => {
        if (err) {
          this.logger.warn({ err: errMsg(err) }, 'google_oauth_error');
          res.redirect(failRedirect);
          return;
        }
        if (!profile) {
          // User pressed Cancel on the Google consent screen.
          res.redirect(failRedirect);
          return;
        }
        // Success path: mint the session cookie and bounce to the SPA root.
        this.authService
          .loginOrLinkGoogle(profile)
          .then(({ accessToken }) => {
            res.cookie('arm_session', accessToken, {
              httpOnly: true,
              sameSite: 'lax',
              secure: env.NODE_ENV === 'production',
              maxAge: 7 * 24 * 60 * 60 * 1000,
            });
            res.redirect(env.FRONTEND_URL);
          })
          .catch((linkErr: unknown) => {
            this.logger.error({ err: errMsg(linkErr) }, 'google_oauth_link_failed');
            // Distinguish 'this email is already linked to a different
            // Google account' from generic failures so the login page can
            // show a useful message instead of "you cancelled".
            if (linkErr instanceof ConflictException) {
              const payload = linkErr.getResponse();
              const code =
                typeof payload === 'string'
                  ? payload
                  : ((payload as { message?: string }).message ?? '');
              if (
                code === 'google_account_mismatch' ||
                linkErr.message === 'google_account_mismatch'
              ) {
                res.redirect(`${env.FRONTEND_URL}/auth/login?error=oauth_conflict`);
                return;
              }
            }
            res.redirect(failRedirect);
          });
      },
    ) as (req: Request, res: Response, next: NextFunction) => void;
    handler(req, res, next);
  }

  @Get('me')
  async getMe(@CurrentFounder() founder: FounderWithoutPassword) {
    // Compute isAdmin from ADMIN_EMAILS env var. Same logic as AdminGuard
    // so the UI and the server-side gate agree on who's an admin.
    const adminEmailsRaw = process.env.ADMIN_EMAILS ?? '';
    const adminEmails = adminEmailsRaw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const isAdmin = adminEmails.includes(founder.email.toLowerCase());

    // Per-project concierge state — drives the chat-first banner and
    // celebration UX. Empty array for founders with no projects.
    const concierge = await this.conciergeState.listForFounder(founder.id);

    return { data: { founder, isAdmin, concierge } };
  }

  @Patch('me/ui-mode')
  async updateUiMode(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Body() dto: UpdateUiModeDto,
  ) {
    const updated = await this.authService.updateUiMode(founder.id, dto.chatFirstUiMode);
    return { data: updated };
  }
}
