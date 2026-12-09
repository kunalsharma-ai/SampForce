import type { PhraseTable } from './types';

/** Usage limits the Console sets (ADR 0140): locked buttons, what is left, plans with more, and the Console screens. */
export const usageLimits = {
  '{count} left today': ['Quedan {count} hoy', 'Encore {count} aujourd’hui', 'Heute noch {count}', 'تبقى {count} اليوم'],
  '{count} left this week': ['Quedan {count} esta semana', 'Encore {count} cette semaine', 'Diese Woche noch {count}', 'تبقى {count} هذا الأسبوع'],
  '{count} left this month': ['Quedan {count} este mes', 'Encore {count} ce mois-ci', 'Diesen Monat noch {count}', 'تبقى {count} هذا الشهر'],
  '{count} left in total': ['Quedan {count} en total', 'Encore {count} au total', 'Insgesamt noch {count}', 'تبقى {count} إجمالاً'],
  '{count} a day': ['{count} al día', '{count} par jour', '{count} pro Tag', '{count} يوميًا'],
  '{count} a week': ['{count} a la semana', '{count} par semaine', '{count} pro Woche', '{count} أسبوعيًا'],
  '{count} a month': ['{count} al mes', '{count} par mois', '{count} pro Monat', '{count} شهريًا'],
  '{count} in total': ['{count} en total', '{count} au total', '{count} insgesamt', '{count} إجمالاً'],
  'Limit reached: {label}.': ['Límite alcanzado: {label}.', 'Limite atteinte : {label}.', 'Limit erreicht: {label}.', 'تم بلوغ الحد: {label}.'],
  'It opens again on {when}.': ['Se abre de nuevo el {when}.', 'Disponible à nouveau le {when}.', 'Wieder verfügbar am {when}.', 'يُفتح مجددًا في {when}.'],
  'This limit does not reset by itself.': ['Este límite no se restablece solo.', 'Cette limite ne se réinitialise pas d’elle-même.', 'Dieses Limit setzt sich nicht von selbst zurück.', 'هذا الحد لا يُعاد ضبطه تلقائيًا.'],
  'This is your workspace’s own limit. Ask your administrator for more.': [
    'Es el límite propio de tu espacio de trabajo. Pide más a tu administrador.',
    'C’est la limite propre à votre espace. Demandez-en davantage à votre administrateur.',
    'Das ist das eigene Limit Ihres Arbeitsbereichs. Fragen Sie Ihren Administrator nach mehr.',
    'هذا هو الحد الخاص بمساحة عملك. اطلب المزيد من المسؤول.',
  ],
  'Plans with more:': ['Planes con más:', 'Offres avec davantage :', 'Tarife mit mehr:', 'خطط بحد أعلى:'],
  'Upgrade plan': ['Mejorar plan', 'Changer d’offre', 'Tarif upgraden', 'ترقية الخطة'],
  'SampForce changed this organisation’s usage limits': [
    'SampForce cambió los límites de uso de esta organización',
    'SampForce a modifié les limites d’utilisation de cette organisation',
    'SampForce hat die Nutzungslimits dieser Organisation geändert',
    'غيّرت SampForce حدود الاستخدام لهذه المؤسسة',
  ],
} satisfies PhraseTable;
