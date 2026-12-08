import { Pipe, PipeTransform } from '@angular/core';

import { plural } from './util';

/** `{{ count | plural: 'task' }}` → "1 task" / "3 tasks". */
@Pipe({ name: 'plural' })
export class PluralPipe implements PipeTransform {
  transform(n: number | null | undefined, one: string, many?: string): string {
    return plural(n, one, many);
  }
}
