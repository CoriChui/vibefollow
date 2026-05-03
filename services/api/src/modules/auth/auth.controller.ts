import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Request, Response } from 'express';
import { parseEnv } from '@ai-revenue-manager/shared';
import { AuthService } from './auth.service.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { Public } from './decorators/public.decorator.js';
import { CurrentFounder } from './decorators/current-founder.decorator.js';
import { GoogleProfile } from './strategies/google.strategy.js';
import { FounderWithoutPassword } from './strategies/jwt.strategy.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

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
  @UseGuards(AuthGuard('google'))
  async googleCallback(@Req() req: Request, @Res() res: Response) {
    const env = parseEnv(process.env);
    const profile = req.user as GoogleProfile;
    const { accessToken } = await this.authService.loginOrLinkGoogle(profile);

    res.cookie('arm_session', accessToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.NODE_ENV === 'production',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return res.redirect(env.FRONTEND_URL);
  }

  @Get('me')
  getMe(@CurrentFounder() founder: FounderWithoutPassword) {
    return { data: { founder } };
  }
}
