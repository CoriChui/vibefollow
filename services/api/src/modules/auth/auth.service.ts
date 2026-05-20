import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { Founder } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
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
