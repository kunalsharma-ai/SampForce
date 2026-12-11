import type { PhraseTable } from './types';

/** Quick edit in the rows of a company's Employees / POCs, and bulk edit of the ticked rows (ADR 0153). */
export const employeeQuickEdit = {
  'Quick edit {name}': ['Edición rápida de {name}', 'Modification rapide de {name}', '{name} schnell bearbeiten', 'تعديل سريع لـ {name}'],
  'Quick edit: name, designation, email, phone and remarks in this row': [
    'Edición rápida: nombre, cargo, correo, teléfono y observaciones en esta fila',
    'Modification rapide : nom, fonction, e-mail, téléphone et remarques dans cette ligne',
    'Schnell bearbeiten: Name, Position, E-Mail, Telefon und Bemerkungen in dieser Zeile',
    'تعديل سريع: الاسم والمسمى الوظيفي والبريد والهاتف والملاحظات في هذا الصف',
  ],
  'Quick edit all shown': ['Edición rápida de todos los mostrados', 'Modification rapide de tous les affichés', 'Alle angezeigten schnell bearbeiten', 'تعديل سريع لكل المعروضين'],
  'Quick edit selected ({count})': ['Edición rápida de seleccionados ({count})', 'Modification rapide de la sélection ({count})', 'Auswahl schnell bearbeiten ({count})', 'تعديل سريع للمحدد ({count})'],
  'Edit details of selected ({count})': ['Editar datos de seleccionados ({count})', 'Modifier les informations de la sélection ({count})', 'Angaben der Auswahl bearbeiten ({count})', 'تعديل بيانات المحدد ({count})'],
  'Save all changes ({count})': ['Guardar todos los cambios ({count})', 'Enregistrer toutes les modifications ({count})', 'Alle Änderungen speichern ({count})', 'حفظ كل التغييرات ({count})'],
  'Cancel editing': ['Cancelar edición', 'Annuler la modification', 'Bearbeiten abbrechen', 'إلغاء التعديل'],
  'Cancel editing {name}': ['Cancelar la edición de {name}', 'Annuler la modification de {name}', 'Bearbeiten von {name} abbrechen', 'إلغاء تعديل {name}'],
  'Save {name}': ['Guardar {name}', 'Enregistrer {name}', '{name} speichern', 'حفظ {name}'],
  'Name of {name}': ['Nombre de {name}', 'Nom de {name}', 'Name von {name}', 'اسم {name}'],
  'Remarks for {name}': ['Observaciones de {name}', 'Remarques pour {name}', 'Bemerkungen zu {name}', 'ملاحظات {name}'],
  'Add a remark': ['Añade una observación', 'Ajoutez une remarque', 'Bemerkung hinzufügen', 'أضف ملاحظة'],
  'Nothing changed.': ['No ha cambiado nada.', "Rien n'a changé.", 'Nichts geändert.', 'لم يتغير شيء.'],
  'Saved changes for {count} employees.': ['Cambios guardados de {count} empleados.', 'Modifications enregistrées pour {count} employés.', 'Änderungen für {count} Personen gespeichert.', 'تم حفظ التغييرات لـ {count} موظفين.'],
  'Saved {saved}. {failed} could not be saved: see the rows still open.': [
    'Guardados {saved}. {failed} no se pudieron guardar: mira las filas que siguen abiertas.',
    '{saved} enregistrés. {failed} non enregistrés : voir les lignes encore ouvertes.',
    '{saved} gespeichert. {failed} konnten nicht gespeichert werden: siehe die noch offenen Zeilen.',
    'تم حفظ {saved}. تعذّر حفظ {failed}: راجع الصفوف التي ما زالت مفتوحة.',
  ],
  'Edit {count} employees': ['Editar {count} empleados', 'Modifier {count} employés', '{count} Personen bearbeiten', 'تعديل {count} موظفين'],
  'Tick what to change. Only ticked details change, for every selected employee. Names, emails and phones are changed in each row with Quick edit.': [
    'Marca lo que quieres cambiar. Solo cambian los datos marcados, para cada empleado seleccionado. Nombres, correos y teléfonos se cambian en cada fila con Edición rápida.',
    'Cochez ce qu’il faut modifier. Seules les informations cochées changent, pour chaque employé sélectionné. Les noms, e-mails et téléphones se modifient dans chaque ligne avec Modification rapide.',
    'Haken Sie an, was sich ändern soll. Nur angehakte Angaben ändern sich, bei jeder ausgewählten Person. Namen, E-Mails und Telefonnummern ändern Sie in jeder Zeile mit „Schnell bearbeiten“.',
    'حدّد ما تريد تغييره. تتغير البيانات المحددة فقط، لكل موظف محدد. تُغيَّر الأسماء والبريد والهواتف في كل صف عبر التعديل السريع.',
  ],
  'How to save the remark': ['Cómo guardar la observación', 'Comment enregistrer la remarque', 'Wie die Bemerkung gespeichert wird', 'طريقة حفظ الملاحظة'],
  'Add under each person’s remarks': ['Añadir bajo las observaciones de cada persona', 'Ajouter sous les remarques de chaque personne', 'Unter die Bemerkungen jeder Person setzen', 'إضافة تحت ملاحظات كل شخص'],
  'Replace their remarks': ['Sustituir sus observaciones', 'Remplacer leurs remarques', 'Ihre Bemerkungen ersetzen', 'استبدال ملاحظاتهم'],
  'Update {count} employees': ['Actualizar {count} empleados', 'Mettre à jour {count} employés', '{count} Personen aktualisieren', 'تحديث {count} موظفين'],
  'Updated {count} employees.': ['{count} empleados actualizados.', '{count} employés mis à jour.', '{count} Personen aktualisiert.', 'تم تحديث {count} موظفين.'],
} as const satisfies PhraseTable;
