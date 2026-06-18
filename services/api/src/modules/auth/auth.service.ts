import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { Founder } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { MetaConversionsService } from '../meta/meta-conversions.service.js';
import { splitName } from '../meta/split-name.js';
import { TelegramNotifierService } from '../telegram/telegram-notifier.service.js';
import { GoogleProfile } from './strategies/google.strategy.js';
import { FounderWithoutPassword } from './strategies/jwt.strategy.js';

const BCRYPT_COST = 12;

export interface AuthResult {
  accessToken: string;
  founder: FounderWithoutPassword;
}

function omitPasswordHash(founder: Founder): FounderWithoutPassword {
  const { passwordHash: _omit, ...rest } = founder;
  return rest;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly metaConversions: MetaConversionsService,
    private readonly telegram: TelegramNotifierService,
  ) {}

  async registerWithPassword(data: {
    email: string;
    password: string;
    name?: string;
  }): Promise<AuthResult> {
    const existing = await this.prisma.founder.findUnique({
      where: { email: data.email },
    });

    if (existing) {
      throw new ConflictException('email_taken');
    }

    const passwordHash = await bcrypt.hash(data.password, BCRYPT_COST);

    const founder = await this.prisma.founder.create({
      data: {
        email: data.email,
        passwordHash,
        name: data.name,
        status: 'active',
      },
    });

    // Fire-and-forget CompleteRegistration funnel event. Deterministic
    // event_id dedupes; the meta service is a no-op when unconfigured and
    // swallows its own errors so signup never blocks on analytics.
    void this.metaConversions
      .sendCompleteRegistrationEvent({
        email: founder.email,
        userId: founder.id,
        metaEventId: `${founder.id}:registration`,
        ...splitName(founder.name),
      })
      .catch(() => null);

    // Fire-and-forget Telegram registration notification.
    // Look up whether this founder came via the demo to distinguish message type.
    const demoLead = await this.prisma.demoLead.findFirst({
      where: { email: founder.email },
      select: { domain: true },
      orderBy: { createdAt: 'desc' },
    });
    void this.telegram
      .notifyRegistration({
        email: founder.email,
        name: founder.name,
        viaDemo: !!demoLead,
        demoDomain: demoLead?.domain ?? null,
      })
      .catch(() => undefined);

    return this.issueToken(founder);
  }

  async validatePassword(email: string, password: string): Promise<Founder | null> {
    const founder = await this.prisma.founder.findUnique({ where: { email } });

    if (!founder || founder.passwordHash === null) {
      return null;
    }

    const isValid = await bcrypt.compare(password, founder.passwordHash);
    return isValid ? founder : null;
  }

  async login(email: string, password: string): Promise<AuthResult> {
    const founder = await this.validatePassword(email, password);

    if (!founder) {
      throw new UnauthorizedException('Invalid credentials');
    }

    await this.prisma.founder.update({
      where: { id: founder.id },
      data: { lastLoginAt: new Date() },
    });

    return this.issueToken(founder);
  }

  async loginOrLinkGoogle(profile: GoogleProfile): Promise<AuthResult> {
    const { email, googleSub, name, avatarUrl } = profile;

    const existing = await this.prisma.founder.findUnique({ where: { email } });

    let founder: Founder;

    if (!existing) {
      founder = await this.prisma.founder.create({
        data: {
          email,
          googleSub,
          name,
          avatarUrl,
          passwordHash: null,
          status: 'active',
        },
      });

      // Fire-and-forget Meta CompleteRegistration — mirrors the password path.
      void this.metaConversions
        .sendCompleteRegistrationEvent({
          email: founder.email,
          userId: founder.id,
          metaEventId: `${founder.id}:registration`,
          ...splitName(founder.name),
        })
        .catch(() => null);

      // Fire-and-forget Telegram registration notification.
      const googleDemoLead = await this.prisma.demoLead.findFirst({
        where: { email: founder.email },
        select: { domain: true },
        orderBy: { createdAt: 'desc' },
      });
      void this.telegram
        .notifyRegistration({
          email: founder.email,
          name: founder.name,
          viaDemo: !!googleDemoLead,
          demoDomain: googleDemoLead?.domain ?? null,
        })
        .catch(() => undefined);
    } else if (existing.googleSub === null) {
      founder = await this.prisma.founder.update({
        where: { id: existing.id },
        data: { googleSub, lastLoginAt: new Date() },
      });
    } else if (existing.googleSub !== googleSub) {
      throw new ConflictException('google_account_mismatch');
    } else {
      founder = await this.prisma.founder.update({
        where: { id: existing.id },
        data: { lastLoginAt: new Date() },
      });
    }

    return this.issueToken(founder);
  }

  issueToken(founder: Founder): AuthResult {
    const accessToken = this.jwtService.sign({ sub: founder.id });
    return { accessToken, founder: omitPasswordHash(founder) };
  }

  async updateUiMode(founderId: string, chatFirstUiMode: boolean): Promise<FounderWithoutPassword> {
    const founder = await this.prisma.founder.update({
      where: { id: founderId },
      data: { chatFirstUiMode },
    });
    return omitPasswordHash(founder);
  }
}
