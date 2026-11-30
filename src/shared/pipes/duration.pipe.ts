import { Pipe, type PipeTransform } from '@angular/core';
import { formatDuration } from '@shared/utils/time.utils';

/** `{{ 388 | duration }}` → "6:28". */
@Pipe({ name: 'duration' })
export class DurationPipe implements PipeTransform {
  transform(seconds: number | null | undefined): string {
    return seconds === null || seconds === undefined || Number.isNaN(seconds) ? '—' : formatDuration(seconds);
  }
}
