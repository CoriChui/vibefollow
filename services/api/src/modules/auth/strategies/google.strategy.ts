import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, Profile } from 'passport-google-oauth20';
import { parseEnv } from '@ai-revenue-manager/shared';

export interface GoogleProfile {
  googleSub: string;
  email: string;
  name: string;
  avatarUrl?: string;
}

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  private readonly configured: boolean;

  constructor() {
    const env = parseEnv(process.env);
    const clientID = env.GOOGLE_CLIENT_ID ?? '';
    const clientSecret = env.GOOGLE_CLIENT_SECRET ?? '';
    const configured = !!env.GOOGLE_CLIENT_ID && !!env.GOOGLE_CLIENT_SECRET;

    super({
      clientID: configured ? clientID : 'noop',
      clientSecret: configured ? clientSecret : 'noop',
      callbackURL: env.GOOGLE_CALLBACK_URL,
      scope: ['email', 'profile'],
    });

    this.configured = configured;
  }

  validate(
    _accessToken: string,
    _refreshToken: string,
    profile: Profile,
  ): GoogleProfile {
    if (!this.configured) {
      throw new UnauthorizedException('Google OAuth not configured');
    }

    const email = profile.emails?.[0]?.value;
    if (!email) {
      throw new UnauthorizedException('No email returned from Google');
    }

    return {
      googleSub: profile.id,
      email,
      name: profile.displayName,
      avatarUrl: profile.photos?.[0]?.value,
    };
  }
}
