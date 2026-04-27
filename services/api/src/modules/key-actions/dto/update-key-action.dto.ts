import { PartialType } from '@nestjs/mapped-types';
import { CreateKeyActionDto } from './create-key-action.dto.js';

export class UpdateKeyActionDto extends PartialType(CreateKeyActionDto) {}
