import type { TranslationKey } from '../i18n';
import type { ProblemKind } from '../pdf/open';

export const problems: Record<ProblemKind, [title: TranslationKey, detail: TranslationKey]> = {
  corrupt: ['corruptTitle', 'corruptDetail'],
  unsupported: ['unsupportedTitle', 'unsupportedDetail'],
  tooLarge: ['tooLargeTitle', 'tooLargeDetail'],
  memory: ['memoryTitle', 'memoryDetail'],
  unreadable: ['unreadableTitle', 'unreadableDetail'],
  multiple: ['multipleTitle', 'multipleDetail'],
  connection: ['connectionTitle', 'connectionDetail'],
  unknown: ['unknownTitle', 'unknownDetail'],
};
