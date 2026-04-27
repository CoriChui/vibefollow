import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Request } from 'express';
import { parseEnv } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../../database/prisma.service.js';
import { Founder } from '@prisma/client';

interface JwtPayload {
  sub: string;
}

export type FounderWithoutPassword = Omit<Founder, 'passwordHash'>;

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(private readonly prisma: PrismaService) {
    const env = parseEnv(process.env);
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        ExtractJwt.fromAuthHeaderAsBearerToken(),
        (req: Request) => {
          return (req?.cookies as Record<string, string>)?.['arm_session'] ?? null;
        },
      ]),
      secretOrKey: env.JWT_SECRET,
      ignoreExpiration: false,
    });
  }

  async validate(payload: JwtPayload): Promise<FounderWithoutPassword> {
    const founder = await this.prisma.founder.findUnique({
      where: { id: payload.sub },
    });

    if (!founder || founder.status !== 'active') {
      throw new UnauthorizedException('Invalid or inactive account');
    }

    const { passwordHash: _omit, ...founderWithoutPassword } = founder;
    return founderWithoutPassword;
  }
}
