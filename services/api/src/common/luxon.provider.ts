import { Provider } from '@nestjs/common';
import { DateTime } from 'luxon';

export const DATE_TIME = 'DATE_TIME';

export const LuxonProvider: Provider = {
  provide: DATE_TIME,
  useValue: DateTime,
};
