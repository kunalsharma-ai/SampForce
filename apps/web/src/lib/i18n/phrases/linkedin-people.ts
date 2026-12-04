import type { PhraseTable } from './types';

/** "Add from LinkedIn" on a company's Employees / POCs (ADR 0120). */
export const linkedinPeople = {
  'Add from LinkedIn': ['Añadir desde LinkedIn', 'Ajouter depuis LinkedIn', 'Aus LinkedIn hinzufügen', 'إضافة من LinkedIn'],
  'Add people from LinkedIn to {company}': ['Añadir personas de LinkedIn a {company}', 'Ajouter des personnes de LinkedIn à {company}', 'Personen aus LinkedIn zu {company} hinzufügen', 'إضافة أشخاص من LinkedIn إلى {company}'],
  'Free and without AI. You choose each person; nobody is added unless you tick them.': [
    'Gratis y sin IA. Tú eliges a cada persona; no se añade a nadie que no marques.',
    'Gratuit et sans IA. Vous choisissez chaque personne ; personne n’est ajouté sans être coché.',
    'Kostenlos und ohne KI. Sie wählen jede Person aus; niemand wird hinzugefügt, den Sie nicht ankreuzen.',
    'مجاني وبدون ذكاء اصطناعي. أنت تختار كل شخص؛ لا يُضاف أحد ما لم تحدده.',
  ],
  'Open the company’s People tab on LinkedIn with the button below.': [
    'Abre la pestaña Personas de la empresa en LinkedIn con el botón de abajo.',
    'Ouvrez l’onglet Personnes de l’entreprise sur LinkedIn avec le bouton ci-dessous.',
    'Öffnen Sie mit der Schaltfläche unten den Reiter „Personen“ des Unternehmens auf LinkedIn.',
    'افتح تبويب الأشخاص الخاص بالشركة على LinkedIn بالزر أدناه.',
  ],
  'Open a LinkedIn people search for this company with the button below. Save the company’s LinkedIn page here to open its People tab instead.': [
    'Abre una búsqueda de personas de esta empresa en LinkedIn con el botón de abajo. Guarda aquí la página de LinkedIn de la empresa para abrir su pestaña Personas.',
    'Ouvrez une recherche de personnes de cette entreprise sur LinkedIn avec le bouton ci-dessous. Enregistrez ici la page LinkedIn de l’entreprise pour ouvrir plutôt son onglet Personnes.',
    'Öffnen Sie mit der Schaltfläche unten eine LinkedIn-Personensuche für dieses Unternehmen. Speichern Sie hier die LinkedIn-Seite des Unternehmens, um stattdessen den Reiter „Personen“ zu öffnen.',
    'افتح بحثًا عن أشخاص هذه الشركة على LinkedIn بالزر أدناه. احفظ صفحة الشركة على LinkedIn هنا لفتح تبويب الأشخاص بدلًا من ذلك.',
  ],
  'Click the SampForce icon in your browser’s toolbar. The panel lists the people on the page, with their name, designation and LinkedIn link.': [
    'Haz clic en el icono de SampForce en la barra del navegador. El panel muestra las personas de la página, con su nombre, cargo y enlace de LinkedIn.',
    'Cliquez sur l’icône SampForce dans la barre d’outils du navigateur. Le panneau liste les personnes de la page, avec leur nom, leur poste et leur lien LinkedIn.',
    'Klicken Sie auf das SampForce-Symbol in der Symbolleiste Ihres Browsers. Das Feld listet die Personen der Seite mit Name, Position und LinkedIn-Link auf.',
    'انقر على أيقونة SampForce في شريط أدوات المتصفح. تعرض اللوحة الأشخاص في الصفحة مع الاسم والمسمى الوظيفي ورابط LinkedIn.',
  ],
  'Tick the people you want. Their email is built from this company’s email pattern; press Check emails to mark each one Verified, Unverified or Invalid.': [
    'Marca a las personas que quieras. Su correo se crea con el patrón de correo de esta empresa; pulsa Comprobar correos para marcar cada uno como Verificado, No verificado o No válido.',
    'Cochez les personnes voulues. Leur e-mail est construit selon le modèle d’e-mail de cette entreprise ; appuyez sur Vérifier les e-mails pour marquer chacun Vérifié, Non vérifié ou Invalide.',
    'Kreuzen Sie die gewünschten Personen an. Ihre E-Mail wird nach dem E-Mail-Muster dieses Unternehmens gebildet; mit „E-Mails prüfen“ wird jede als Bestätigt, Unbestätigt oder Ungültig markiert.',
    'حدد الأشخاص الذين تريدهم. يُنشأ بريدهم من نمط بريد هذه الشركة؛ اضغط فحص البريد لتمييز كل عنوان كموثّق أو غير موثّق أو غير صالح.',
  ],
  'Press Add to {company}. They appear here under Employees / POCs and in Contacts. Anyone already in SampForce is not added twice.': [
    'Pulsa Añadir a {company}. Aparecerán aquí en Empleados / contactos clave y en Contactos. Nadie que ya esté en SampForce se añade dos veces.',
    'Appuyez sur Ajouter à {company}. Ils apparaissent ici dans Employés / interlocuteurs et dans Contacts. Personne déjà dans SampForce n’est ajouté deux fois.',
    'Drücken Sie „Zu {company} hinzufügen“. Sie erscheinen hier unter Mitarbeiter / Ansprechpartner und in Kontakte. Wer schon in SampForce ist, wird nicht doppelt hinzugefügt.',
    'اضغط إضافة إلى {company}. يظهرون هنا تحت الموظفين / جهات الاتصال وفي جهات الاتصال. لا يُضاف من هو موجود في SampForce مرتين.',
  ],
  'Not installed yet? Get the SampForce browser extension under': [
    '¿Aún no está instalada? Consigue la extensión de SampForce en',
    'Pas encore installée ? Obtenez l’extension SampForce dans',
    'Noch nicht installiert? Die SampForce-Browsererweiterung finden Sie unter',
    'لم تُثبّت بعد؟ احصل على إضافة SampForce للمتصفح من',
  ],
  'Integrations, Browser extension': ['Integraciones, Extensión del navegador', 'Intégrations, Extension du navigateur', 'Integrationen, Browsererweiterung', 'التكاملات، إضافة المتصفح'],
  'Open People on LinkedIn': ['Abrir Personas en LinkedIn', 'Ouvrir Personnes sur LinkedIn', 'Personen auf LinkedIn öffnen', 'فتح الأشخاص على LinkedIn'],
  'Search LinkedIn': ['Buscar en LinkedIn', 'Rechercher sur LinkedIn', 'Auf LinkedIn suchen', 'البحث في LinkedIn'],
} satisfies PhraseTable;
