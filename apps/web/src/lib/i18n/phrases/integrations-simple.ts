import type { PhraseTable } from './types';

/**
 * API & Integrations, simplified (ADR 0105): the Integrations / My mailbox / Apps / Developer tabs, the Connected table,
 * Available and Not in your plan, sign-in connections (Microsoft 365, Google Workspace), custom integrations, the
 * company dialer, and the new connection states.
 */
export const integrationsSimple = {
  'SampForce made this secret. Paste it into the other system with the address above. To change it, press Edit and type a new one.': [
    'SampForce creó este secreto. Pégalo en el otro sistema junto con la dirección de arriba. Para cambiarlo, pulsa Editar y escribe uno nuevo.',
    'SampForce a créé ce secret. Collez-le dans l’autre système avec l’adresse ci-dessus. Pour le changer, appuyez sur Modifier et saisissez-en un nouveau.',
    'SampForce hat dieses Geheimnis erstellt. Fügen Sie es zusammen mit der Adresse oben im anderen System ein. Zum Ändern auf Bearbeiten drücken und ein neues eingeben.',
    'أنشأ SampForce هذا السر. الصقه في النظام الآخر مع العنوان أعلاه. لتغييره اضغط تعديل واكتب سرًا جديدًا.',
  ],
  // Tabs
  'My mailbox & calendar': ['Mi buzón y calendario', 'Ma boîte mail et mon agenda', 'Mein Postfach & Kalender', 'بريدي وتقويمي'],
  'Apps & servers': ['Apps y servidores', 'Applications et serveurs', 'Apps & Server', 'التطبيقات والخوادم'],
  Developer: ['Desarrolladores', 'Développeurs', 'Entwickler', 'المطوّرون'],

  'Connect the tools your organisation uses. SampForce decides which integrations your plan includes; your Super Workspace admin connects them here.': [
    'Conecta las herramientas que usa tu organización. SampForce decide qué integraciones incluye tu plan; el administrador de tu Super Workspace las conecta aquí.',
    'Connectez les outils de votre organisation. SampForce décide quelles intégrations votre offre comprend ; l’administrateur de votre Super Workspace les connecte ici.',
    'Verbinden Sie die Tools Ihrer Organisation. SampForce legt fest, welche Integrationen Ihr Tarif enthält; der Administrator Ihres Super Workspace verbindet sie hier.',
    'اربط الأدوات التي تستخدمها مؤسستك. يحدد SampForce التكاملات المشمولة في خطتك، ويربطها مسؤول Super Workspace من هنا.',
  ],

  // Integrations tab
  'Connect once for the whole company: sign in or enter keys, test, done. Keys and sign-ins are stored encrypted and never shown again, not even to SampForce.': [
    'Conecta una sola vez para toda la empresa: inicia sesión o introduce las claves, prueba y listo. Las claves y los inicios de sesión se guardan cifrados y no se vuelven a mostrar, ni siquiera a SampForce.',
    'Connectez une seule fois pour toute l’entreprise : connectez-vous ou saisissez les clés, testez, c’est fait. Les clés et connexions sont chiffrées et jamais réaffichées, pas même à SampForce.',
    'Einmal für das ganze Unternehmen verbinden: anmelden oder Schlüssel eingeben, testen, fertig. Schlüssel und Anmeldungen werden verschlüsselt gespeichert und nie wieder angezeigt, auch nicht SampForce.',
    'اربط مرة واحدة للشركة كلها: سجّل الدخول أو أدخل المفاتيح، ثم اختبر وانتهيت. تُحفظ المفاتيح وعمليات تسجيل الدخول مشفّرة ولا تُعرض مرة أخرى، ولا حتى لـ SampForce.',
  ],
  'Add custom integration': ['Añadir integración personalizada', 'Ajouter une intégration personnalisée', 'Eigene Integration hinzufügen', 'إضافة تكامل مخصّص'],
  'Connected integrations': ['Integraciones conectadas', 'Intégrations connectées', 'Verbundene Integrationen', 'التكاملات المتصلة'],
  Integration: ['Integración', 'Intégration', 'Integration', 'التكامل'],
  Account: ['Cuenta', 'Compte', 'Konto', 'الحساب'],
  'Last sync': ['Última sincronización', 'Dernière synchronisation', 'Letzte Synchronisierung', 'آخر مزامنة'],
  Manage: ['Gestionar', 'Gérer', 'Verwalten', 'إدارة'],
  'Manage {name}': ['Gestionar {name}', 'Gérer {name}', '{name} verwalten', 'إدارة {name}'],
  'Nothing connected yet. Start with one of the integrations below.': [
    'Aún no hay nada conectado. Empieza con una de las integraciones de abajo.',
    'Rien n’est encore connecté. Commencez par l’une des intégrations ci-dessous.',
    'Noch nichts verbunden. Beginnen Sie mit einer der Integrationen unten.',
    'لا يوجد أي اتصال بعد. ابدأ بأحد التكاملات أدناه.',
  ],
  'Disconnected:': ['Desconectadas:', 'Déconnectées :', 'Getrennt:', 'غير متصلة:'],
  'See all {count} available': ['Ver las {count} disponibles', 'Voir les {count} disponibles', 'Alle {count} verfügbaren ansehen', 'عرض كل المتاح ({count})'],
  'Everything your plan includes is connected.': ['Todo lo que incluye tu plan está conectado.', 'Tout ce que comprend votre offre est connecté.', 'Alles, was Ihr Tarif enthält, ist verbunden.', 'كل ما تتضمنه خطتك متصل.'],
  'Available integrations': ['Integraciones disponibles', 'Intégrations disponibles', 'Verfügbare Integrationen', 'التكاملات المتاحة'],
  'Integrations not in your plan': ['Integraciones que no están en tu plan', 'Intégrations hors de votre offre', 'Integrationen außerhalb Ihres Tarifs', 'تكاملات ليست ضمن خطتك'],
  'Sign in with your company account': ['Inicia sesión con la cuenta de tu empresa', 'Connectez-vous avec le compte de votre entreprise', 'Mit dem Unternehmenskonto anmelden', 'سجّل الدخول بحساب شركتك'],
  'Set up in SampForce': ['Se configura en SampForce', 'Se configure dans SampForce', 'Wird in SampForce eingerichtet', 'يُعدّ داخل SampForce'],
  'Enter keys and test': ['Introduce las claves y prueba', 'Saisissez les clés et testez', 'Schlüssel eingeben und testen', 'أدخل المفاتيح واختبر'],
  'This integration is not included in your current plan. Contact your administrator.': [
    'Esta integración no está incluida en tu plan actual. Contacta con tu administrador.',
    'Cette intégration n’est pas incluse dans votre offre actuelle. Contactez votre administrateur.',
    'Diese Integration ist in Ihrem aktuellen Tarif nicht enthalten. Wenden Sie sich an Ihren Administrator.',
    'هذا التكامل غير مشمول في خطتك الحالية. تواصل مع المسؤول.',
  ],

  // Add integration
  'Everything your plan includes, by category. Pick one and press Connect.': [
    'Todo lo que incluye tu plan, por categoría. Elige una y pulsa Conectar.',
    'Tout ce que comprend votre offre, par catégorie. Choisissez-en une et appuyez sur Connecter.',
    'Alles, was Ihr Tarif enthält, nach Kategorie. Wählen Sie eine und drücken Sie Verbinden.',
    'كل ما تتضمنه خطتك، مصنّفًا. اختر واحدًا واضغط اتصال.',
  ],
  'Nothing matches. Try another word, or add a custom integration.': [
    'No hay coincidencias. Prueba otra palabra o añade una integración personalizada.',
    'Aucun résultat. Essayez un autre mot ou ajoutez une intégration personnalisée.',
    'Keine Treffer. Versuchen Sie ein anderes Wort oder fügen Sie eine eigene Integration hinzu.',
    'لا توجد نتائج. جرّب كلمة أخرى أو أضف تكاملًا مخصّصًا.',
  ],
  'Don’t see what you need? It may not be in your plan: contact your administrator, or add a custom integration.': [
    '¿No ves lo que necesitas? Puede que no esté en tu plan: contacta con tu administrador o añade una integración personalizada.',
    'Vous ne trouvez pas ce qu’il vous faut ? Ce n’est peut-être pas dans votre offre : contactez votre administrateur ou ajoutez une intégration personnalisée.',
    'Nicht gefunden, was Sie brauchen? Es ist vielleicht nicht in Ihrem Tarif: Wenden Sie sich an Ihren Administrator oder fügen Sie eine eigene Integration hinzu.',
    'لا تجد ما تحتاجه؟ قد لا يكون ضمن خطتك: تواصل مع المسؤول، أو أضف تكاملًا مخصّصًا.',
  ],
  'API type': ['Tipo de API', 'Type d’API', 'API-Typ', 'نوع واجهة API'],

  // Sign-in connections
  'Use your own {provider} app (optional)': ['Usar tu propia app de {provider} (opcional)', 'Utiliser votre propre application {provider} (facultatif)', 'Eigene {provider}-App verwenden (optional)', 'استخدام تطبيق {provider} الخاص بك (اختياري)'],
  'Most companies skip this. Add this redirect address to your app first:': [
    'La mayoría de las empresas se lo saltan. Añade primero esta dirección de redirección a tu app:',
    'La plupart des entreprises passent cette étape. Ajoutez d’abord cette adresse de redirection à votre application :',
    'Die meisten Unternehmen überspringen das. Fügen Sie Ihrer App zuerst diese Weiterleitungsadresse hinzu:',
    'تتخطى معظم الشركات هذه الخطوة. أضف أولًا عنوان إعادة التوجيه هذا إلى تطبيقك:',
  ],
  'Opening sign-in…': ['Abriendo el inicio de sesión…', 'Ouverture de la connexion…', 'Anmeldung wird geöffnet…', 'جارٍ فتح تسجيل الدخول…'],
  'You sign in on {name}’s own page. SampForce never sees your password; the sign-in is stored encrypted, not even SampForce staff can see it.': [
    'Inicias sesión en la propia página de {name}. SampForce nunca ve tu contraseña; el inicio de sesión se guarda cifrado y ni siquiera el personal de SampForce puede verlo.',
    'Vous vous connectez sur la page de {name}. SampForce ne voit jamais votre mot de passe ; la connexion est chiffrée, même l’équipe SampForce ne peut pas la voir.',
    'Sie melden sich auf der Seite von {name} an. SampForce sieht Ihr Passwort nie; die Anmeldung wird verschlüsselt gespeichert, nicht einmal SampForce-Mitarbeiter können sie sehen.',
    'تسجّل الدخول من صفحة {name} نفسها. لا يرى SampForce كلمة مرورك أبدًا، ويُحفظ تسجيل الدخول مشفّرًا فلا يراه حتى موظفو SampForce.',
  ],
  'Connected. The sign-in is stored encrypted.': ['Conectado. El inicio de sesión se guarda cifrado.', 'Connecté. La connexion est stockée chiffrée.', 'Verbunden. Die Anmeldung wird verschlüsselt gespeichert.', 'تم الاتصال. يُحفظ تسجيل الدخول مشفّرًا.'],
  '{name} is connected for your organisation. Next step:': ['{name} está conectado para tu organización. Siguiente paso:', '{name} est connecté pour votre organisation. Étape suivante :', '{name} ist für Ihre Organisation verbunden. Nächster Schritt:', '{name} متصل لمؤسستك. الخطوة التالية:'],
  'Webhook address': ['Dirección del webhook', 'Adresse du webhook', 'Webhook-Adresse', 'عنوان خطاف الويب'],
  'Paste this address into the other system’s webhook settings, with the same signing secret, so new records arrive within seconds.': [
    'Pega esta dirección en los ajustes de webhook del otro sistema, con el mismo secreto de firma, para que los registros nuevos lleguen en segundos.',
    'Collez cette adresse dans les réglages de webhook de l’autre système, avec le même secret de signature, pour que les nouveaux enregistrements arrivent en quelques secondes.',
    'Fügen Sie diese Adresse mit demselben Signaturgeheimnis in die Webhook-Einstellungen des anderen Systems ein, damit neue Datensätze in Sekunden ankommen.',
    'الصق هذا العنوان في إعدادات خطاف الويب في النظام الآخر، مع سر التوقيع نفسه، لتصل السجلات الجديدة خلال ثوانٍ.',
  ],
  'Link my mailbox': ['Vincular mi buzón', 'Lier ma boîte mail', 'Mein Postfach verknüpfen', 'ربط بريدي'],
  'Open Website Enquiry': ['Abrir Consultas del sitio web', 'Ouvrir Demandes du site web', 'Website-Anfragen öffnen', 'فتح استفسارات الموقع'],

  // Connection states and categories
  'Connection required': ['Conexión necesaria', 'Connexion requise', 'Verbindung erforderlich', 'يلزم الاتصال'],
  Connecting: ['Conectando', 'Connexion en cours', 'Wird verbunden', 'جارٍ الاتصال'],
  'Connected, not tested': ['Conectado, sin probar', 'Connecté, non testé', 'Verbunden, nicht getestet', 'متصل، لم يُختبر'],
  'Connection failed': ['Error de conexión', 'Échec de la connexion', 'Verbindung fehlgeschlagen', 'فشل الاتصال'],
  'Reauthorization required': ['Hay que volver a autorizar', 'Nouvelle autorisation requise', 'Erneute Autorisierung erforderlich', 'تلزم إعادة التفويض'],
  'Lead sources': ['Fuentes de leads', 'Sources de prospects', 'Lead-Quellen', 'مصادر العملاء المحتملين'],

  // Custom integration fields
  'Who makes the app or API, for your records.': ['Quién hace la app o la API, para tus registros.', 'Qui édite l’application ou l’API, pour mémoire.', 'Wer die App oder API anbietet, für Ihre Unterlagen.', 'الجهة المطوّرة للتطبيق أو الواجهة، للرجوع إليها.'],

  // Company dialer
  'Company dialers': ['Marcadores de la empresa', 'Numéroteurs de l’entreprise', 'Unternehmens-Dialer', 'طلّابات الشركة'],
  'Add a company dialer': ['Añadir un marcador de la empresa', 'Ajouter un numéroteur d’entreprise', 'Unternehmens-Dialer hinzufügen', 'إضافة طلّاب للشركة'],
  'Add {provider} for the whole company': ['Añadir {provider} para toda la empresa', 'Ajouter {provider} pour toute l’entreprise', '{provider} für das ganze Unternehmen hinzufügen', 'إضافة {provider} للشركة كلها'],
  'Connected once by your Super Workspace admin; everyone in your organisation can call with them. Calls ring each caller’s own work phone.': [
    'Los conecta una vez el administrador de tu Super Workspace; todos en tu organización pueden llamar con ellos. Las llamadas suenan en el teléfono de trabajo de quien llama.',
    'Connectés une fois par l’administrateur de votre Super Workspace ; tout le monde dans votre organisation peut appeler avec. Les appels sonnent sur le téléphone professionnel de chaque appelant.',
    'Einmal vom Administrator Ihres Super Workspace verbunden; alle in Ihrer Organisation können damit anrufen. Anrufe klingeln auf dem eigenen Arbeitstelefon der anrufenden Person.',
    'يربطها مسؤول Super Workspace مرة واحدة، ويستطيع الجميع في مؤسستك الاتصال بها. ترن المكالمات على هاتف العمل الخاص بكل متصل.',
  ],
  'None yet. Add one to let everyone call through your company’s phone system.': [
    'Aún no hay ninguno. Añade uno para que todos llamen a través del sistema telefónico de tu empresa.',
    'Aucun pour l’instant. Ajoutez-en un pour que tout le monde appelle via le système téléphonique de l’entreprise.',
    'Noch keiner. Fügen Sie einen hinzu, damit alle über die Telefonanlage Ihres Unternehmens anrufen.',
    'لا يوجد بعد. أضف واحدًا ليتصل الجميع عبر نظام هاتف شركتك.',
  ],
  'None yet. Your Super Workspace admin can connect one under API & Integrations.': [
    'Aún no hay ninguno. El administrador de tu Super Workspace puede conectar uno en API e integraciones.',
    'Aucun pour l’instant. L’administrateur de votre Super Workspace peut en connecter un dans API et intégrations.',
    'Noch keiner. Der Administrator Ihres Super Workspace kann unter API & Integrationen einen verbinden.',
    'لا يوجد بعد. يستطيع مسؤول Super Workspace ربط واحد من واجهات API والتكاملات.',
  ],
  'Managed by your Super Workspace admin': ['Lo gestiona el administrador de tu Super Workspace', 'Géré par l’administrateur de votre Super Workspace', 'Wird vom Administrator Ihres Super Workspace verwaltet', 'يديره مسؤول Super Workspace'],
  'The Dialer integration is not included in your current plan. Contact your administrator.': [
    'La integración Marcador no está incluida en tu plan actual. Contacta con tu administrador.',
    'L’intégration Composeur n’est pas incluse dans votre offre actuelle. Contactez votre administrateur.',
    'Die Dialer-Integration ist in Ihrem aktuellen Tarif nicht enthalten. Wenden Sie sich an Ihren Administrator.',
    'تكامل برنامج الاتصال غير مشمول في خطتك الحالية. تواصل مع المسؤول.',
  ],
  // Only what SampForce gave the organisation (ADR 0142)
  'Connect the tools SampForce has given your organisation. Your Super Workspace admin connects them here; ask SampForce for anything else.': [
    'Conecta las herramientas que SampForce ha dado a tu organización. El administrador de tu Super Workspace las conecta aquí; pide a SampForce cualquier otra.',
    'Connectez les outils que SampForce a donnés à votre organisation. L’administrateur de votre Super Workspace les connecte ici ; demandez à SampForce pour tout autre outil.',
    'Verbinden Sie die Tools, die SampForce Ihrer Organisation freigegeben hat. Der Administrator Ihres Super Workspace verbindet sie hier; alles andere erfragen Sie bei SampForce.',
    'اربط الأدوات التي منحها SampForce لمؤسستك. يربطها مسؤول Super Workspace من هنا؛ واطلب من SampForce أي أداة أخرى.',
  ],
  'These are the integrations SampForce has given your organisation. Pick one: enter the details, test, done.': [
    'Estas son las integraciones que SampForce ha dado a tu organización. Elige una: introduce los datos, prueba y listo.',
    'Voici les intégrations que SampForce a données à votre organisation. Choisissez-en une : saisissez les informations, testez, c’est fait.',
    'Das sind die Integrationen, die SampForce Ihrer Organisation freigegeben hat. Wählen Sie eine: Daten eingeben, testen, fertig.',
    'هذه هي التكاملات التي منحها SampForce لمؤسستك. اختر واحدًا: أدخل البيانات، ثم اختبر وانتهيت.',
  ],
  'The integrations SampForce has given your organisation. Pick one and press Connect.': [
    'Las integraciones que SampForce ha dado a tu organización. Elige una y pulsa Conectar.',
    'Les intégrations que SampForce a données à votre organisation. Choisissez-en une et appuyez sur Connecter.',
    'Die Integrationen, die SampForce Ihrer Organisation freigegeben hat. Wählen Sie eine und klicken Sie auf Verbinden.',
    'التكاملات التي منحها SampForce لمؤسستك. اختر واحدًا واضغط اتصال.',
  ],
  'Nothing matches. Try another word.': ['Nada coincide. Prueba con otra palabra.', 'Aucun résultat. Essayez un autre mot.', 'Keine Treffer. Versuchen Sie ein anderes Wort.', 'لا توجد نتائج. جرّب كلمة أخرى.'],
  'SampForce has not given your organisation any integrations yet.': [
    'SampForce aún no ha dado ninguna integración a tu organización.',
    'SampForce n’a encore donné aucune intégration à votre organisation.',
    'SampForce hat Ihrer Organisation noch keine Integrationen freigegeben.',
    'لم يمنح SampForce مؤسستك أي تكامل بعد.',
  ],
  'Need another tool? SampForce adds it for your organisation, then it appears here. Ask your SampForce contact.': [
    '¿Necesitas otra herramienta? SampForce la añade para tu organización y entonces aparece aquí. Pregunta a tu contacto de SampForce.',
    'Besoin d’un autre outil ? SampForce l’ajoute pour votre organisation, puis il apparaît ici. Demandez à votre contact SampForce.',
    'Brauchen Sie ein anderes Tool? SampForce fügt es für Ihre Organisation hinzu, dann erscheint es hier. Fragen Sie Ihren SampForce-Kontakt.',
    'تحتاج أداة أخرى؟ يضيفها SampForce لمؤسستك ثم تظهر هنا. اسأل جهة اتصالك في SampForce.',
  ],
  'Start with SampBidx, SampConnect or your email accounts. Each takes a minute: enter the details, test, done.': [
    'Empieza con SampBidx, SampConnect o tus cuentas de correo. Cada una lleva un minuto: introduce los datos, prueba y listo.',
    'Commencez par SampBidx, SampConnect ou vos comptes e-mail. Chacun prend une minute : saisissez les informations, testez, c’est fait.',
    'Beginnen Sie mit SampBidx, SampConnect oder Ihren E-Mail-Konten. Jedes dauert eine Minute: Daten eingeben, testen, fertig.',
    'ابدأ بـ SampBidx أو SampConnect أو حسابات بريدك. كل منها يستغرق دقيقة: أدخل البيانات، ثم اختبر وانتهيت.',
  ],
  'Not given to your organisation': ['No dado a tu organización', 'Non donné à votre organisation', 'Ihrer Organisation nicht freigegeben', 'غير ممنوح لمؤسستك'],
} as const satisfies PhraseTable;
