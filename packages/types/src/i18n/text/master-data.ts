import type { TextTable } from '../catalogue';

/** Master Data (ADR 0128): the API's messages about list values, their import and their use on records. */
export const masterDataText = {
  'Value not found.': ['Valor no encontrado.', 'Valeur introuvable.', 'Wert nicht gefunden.', 'القيمة غير موجودة.'],
  'Choose a country': ['Elige un país', 'Choisissez un pays', 'Wählen Sie ein Land', 'اختر دولة'],
  'Enter a country code': ['Escribe un código de país', 'Saisissez un code pays', 'Geben Sie einen Ländercode ein', 'أدخل رمز الدولة'],
  'Use 160 characters or fewer': ['Usa 160 caracteres o menos', 'Utilisez 160 caractères au maximum', 'Verwenden Sie höchstens 160 Zeichen', 'استخدم 160 حرفًا أو أقل'],
  'Use a two-letter code, or X and up to 8 letters or digits for a place without one.': [
    'Usa un código de dos letras, o X y hasta 8 letras o cifras para un lugar que no lo tenga.',
    'Utilisez un code de deux lettres, ou X suivi de 8 lettres ou chiffres au plus pour un lieu qui n’en a pas.',
    'Verwenden Sie einen Code aus zwei Buchstaben oder X und bis zu 8 Buchstaben oder Ziffern für einen Ort ohne Code.',
    'استخدم رمزًا من حرفين، أو X ثم حتى 8 أحرف أو أرقام لمكان بلا رمز.',
  ],
  'That country is already in the list.': ['Ese país ya está en la lista.', 'Ce pays est déjà dans la liste.', 'Dieses Land ist schon in der Liste.', 'هذه الدولة موجودة في القائمة بالفعل.'],
  'Choose departments from the list.': ['Elige departamentos de la lista.', 'Choisissez des services dans la liste.', 'Wählen Sie Abteilungen aus der Liste.', 'اختر الأقسام من القائمة.'],
  'Choose industries from the list.': ['Elige sectores de la lista.', 'Choisissez des secteurs dans la liste.', 'Wählen Sie Branchen aus der Liste.', 'اختر القطاعات من القائمة.'],
  'Choose a designation from the list.': ['Elige un cargo de la lista.', 'Choisissez un poste dans la liste.', 'Wählen Sie eine Position aus der Liste.', 'اختر مسمى وظيفيًا من القائمة.'],
  'Only administrators can add countries.': ['Solo los administradores pueden añadir países.', 'Seuls les administrateurs peuvent ajouter des pays.', 'Nur Administratoren können Länder hinzufügen.', 'يمكن للمسؤولين فقط إضافة الدول.'],
  'That value is already in the list.': ['Ese valor ya está en la lista.', 'Cette valeur est déjà dans la liste.', 'Dieser Wert ist schon in der Liste.', 'هذه القيمة موجودة في القائمة بالفعل.'],
  'That value is in the list but turned off. Turn it on instead.': [
    'Ese valor está en la lista pero desactivado. Actívalo en su lugar.',
    'Cette valeur est dans la liste mais désactivée. Réactivez-la plutôt.',
    'Dieser Wert ist in der Liste, aber ausgeschaltet. Schalten Sie ihn stattdessen ein.',
    'هذه القيمة موجودة في القائمة لكنها معطلة. فعّلها بدلًا من ذلك.',
  ],
  'That pattern is already in the list.': ['Ese patrón ya está en la lista.', 'Ce modèle est déjà dans la liste.', 'Dieses Muster ist schon in der Liste.', 'هذا النمط موجود في القائمة بالفعل.'],
  'A country’s code cannot change. Add a new country instead.': [
    'El código de un país no puede cambiar. Añade un país nuevo.',
    'Le code d’un pays ne peut pas changer. Ajoutez plutôt un nouveau pays.',
    'Der Code eines Landes kann sich nicht ändern. Fügen Sie stattdessen ein neues Land hinzu.',
    'لا يمكن تغيير رمز الدولة. أضف دولة جديدة بدلًا من ذلك.',
  ],
  'Use placeholders like {first}.{last}, with letters, digits, dots, dashes or underscores between them.': [
    'Usa marcadores como {first}.{last}, con letras, cifras, puntos, guiones o guiones bajos entre ellos.',
    'Utilisez des repères comme {first}.{last}, avec des lettres, chiffres, points, tirets ou tirets bas entre eux.',
    'Verwenden Sie Platzhalter wie {first}.{last}, mit Buchstaben, Ziffern, Punkten, Bindestrichen oder Unterstrichen dazwischen.',
    'استخدم عناصر نائبة مثل {first}.{last}، وبينها أحرف أو أرقام أو نقاط أو شرطات أو شرطات سفلية.',
  ],
  '{count} records use this value. Turn it off instead, or change them first.': [
    '{count} registros usan este valor. Desactívalo en su lugar o cámbialos primero.',
    '{count} fiches utilisent cette valeur. Désactivez-la plutôt, ou modifiez-les d’abord.',
    '{count} Datensätze verwenden diesen Wert. Schalten Sie ihn stattdessen aus oder ändern Sie sie zuerst.',
    '{count} من السجلات تستخدم هذه القيمة. عطّلها بدلًا من ذلك، أو غيّرها أولًا.',
  ],
  '{count} other values belong to this one. Move or delete them first, or turn it off.': [
    '{count} valores más pertenecen a este. Muévelos o elimínalos primero, o desactívalo.',
    '{count} autres valeurs dépendent de celle-ci. Déplacez-les ou supprimez-les d’abord, ou désactivez-la.',
    '{count} andere Werte gehören zu diesem. Verschieben oder löschen Sie sie zuerst oder schalten Sie ihn aus.',
    '{count} من القيم الأخرى تتبع هذه القيمة. انقلها أو احذفها أولًا، أو عطّلها.',
  ],
  'List every value of this kind exactly once.': ['Indica cada valor de este tipo exactamente una vez.', 'Indiquez chaque valeur de ce type une seule fois.', 'Nennen Sie jeden Wert dieser Art genau einmal.', 'اذكر كل قيمة من هذا النوع مرة واحدة فقط.'],
  'The largest size must be at least the smallest.': ['El tamaño mayor debe ser al menos el menor.', 'La taille maximale doit être au moins égale à la minimale.', 'Die größte Größe muss mindestens die kleinste sein.', 'يجب ألا يقل الحجم الأكبر عن الأصغر.'],
  'Import up to 20,000 rows at a time': ['Importa hasta 20.000 filas a la vez', 'Importez jusqu’à 20 000 lignes à la fois', 'Importieren Sie bis zu 20.000 Zeilen auf einmal', 'استورد حتى 20,000 صف في كل مرة'],
  'The file has no rows': ['El archivo no tiene filas', 'Le fichier n’a aucune ligne', 'Die Datei hat keine Zeilen', 'الملف لا يحتوي على صفوف'],
} satisfies TextTable;
