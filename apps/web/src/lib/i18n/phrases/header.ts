import type { PhraseTable } from './types';

/** The compact workspace header (2026-12-09): the colour theme picker and its light, dark and automatic choice. */
export const header = {
  'Colour theme': ['Tema de color', 'Thème de couleur', 'Farbthema', 'سمة الألوان'],
  'Colour theme: {name}': ['Tema de color: {name}', 'Thème de couleur : {name}', 'Farbthema: {name}', 'سمة الألوان: {name}'],
  'Colour mode': ['Modo de color', 'Mode de couleur', 'Farbmodus', 'وضع الألوان'],
} as const satisfies PhraseTable;
