import { IsArray, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { MCP_SCOPES, McpScope } from '../api-key.service.js';

export class IssueMcpKeyDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsArray()
  @IsEnum(MCP_SCOPES, { each: true })
  scopes?: McpScope[];
}
