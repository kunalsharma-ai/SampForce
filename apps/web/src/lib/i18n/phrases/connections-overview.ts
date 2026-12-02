import type { PhraseTable } from './types';

/**
 * "Your connections" (ADR 0110): the one list of every connection on the Integrations tab, its map, the side panel that
 * opens to manage or add one, and the labels of what was entered (sent by the server, read with t.maybe).
 */
export const connectionsOverview = {
  // Header, counts and filters
  'Your connections': ['Tus conexiones', 'Vos connexions', 'Ihre Verbindungen', 'اتصالاتك'],
  'Everything your organisation has connected to SampForce, in one place. Open any connection to see what was entered, test it or change it. Keys and passwords stay hidden.': [
    'Todo lo que tu organización ha conectado a SampForce, en un solo lugar. Abre cualquier conexión para ver qué se introdujo, probarla o cambiarla. Las claves y contraseñas siguen ocultas.',
    'Tout ce que votre organisation a connecté à SampForce, au même endroit. Ouvrez une connexion pour voir ce qui a été saisi, la tester ou la modifier. Les clés et mots de passe restent masqués.',
    'Alles, was Ihre Organisation mit SampForce verbunden hat, an einem Ort. Öffnen Sie eine Verbindung, um zu sehen, was eingegeben wurde, sie zu testen oder zu ändern. Schlüssel und Passwörter bleiben verborgen.',
    'كل ما ربطته مؤسستك بـ SampForce في مكان واحد. افتح أي اتصال لترى ما أُدخل فيه أو لتختبره أو تغيّره. تبقى المفاتيح وكلمات المرور مخفية.',
  ],
  'Add a connection': ['Añadir una conexión', 'Ajouter une connexion', 'Verbindung hinzufügen', 'إضافة اتصال'],
  Connections: ['Conexiones', 'Connexions', 'Verbindungen', 'الاتصالات'],
  'No connection matches this filter.': ['Ninguna conexión coincide con este filtro.', 'Aucune connexion ne correspond à ce filtre.', 'Keine Verbindung passt zu diesem Filter.', 'لا يوجد اتصال يطابق هذا الفلتر.'],
  'Start with your email server, Microsoft 365 or your website. Each takes a minute: enter the details, test, done.': [
    'Empieza por tu servidor de correo, Microsoft 365 o tu sitio web. Cada uno lleva un minuto: introduce los datos, prueba y listo.',
    'Commencez par votre serveur de messagerie, Microsoft 365 ou votre site web. Chacun prend une minute : saisissez les informations, testez, c’est fait.',
    'Beginnen Sie mit Ihrem E-Mail-Server, Microsoft 365 oder Ihrer Website. Jede Verbindung dauert eine Minute: Angaben eingeben, testen, fertig.',
    'ابدأ بخادم بريدك أو Microsoft 365 أو موقعك الإلكتروني. يستغرق كل منها دقيقة: أدخل البيانات واختبر وانتهيت.',
  ],

  // Groups
  'Phone & messages': ['Teléfono y mensajes', 'Téléphone et messages', 'Telefon & Nachrichten', 'الهاتف والرسائل'],
  'Leads & website': ['Leads y sitio web', 'Prospects et site web', 'Leads & Website', 'العملاء المحتملون والموقع'],
  'Sampledge apps': ['Apps de Sampledge', 'Applications Sampledge', 'Sampledge-Apps', 'تطبيقات Sampledge'],
  'Payments & documents': ['Pagos y documentos', 'Paiements et documents', 'Zahlungen & Dokumente', 'المدفوعات والمستندات'],
  'Developer access': ['Acceso para desarrolladores', 'Accès développeurs', 'Entwicklerzugang', 'وصول المطوّرين'],
  'Other apps': ['Otras apps', 'Autres applications', 'Andere Apps', 'تطبيقات أخرى'],

  // Map
  'How everything connects to SampForce': ['Cómo se conecta todo a SampForce', 'Comment tout se connecte à SampForce', 'Wie alles mit SampForce verbunden ist', 'كيف يتصل كل شيء بـ SampForce'],
  'Connection map': ['Mapa de conexiones', 'Carte des connexions', 'Verbindungskarte', 'خريطة الاتصالات'],

  // One connection
  'Checked {when}': ['Comprobada {when}', 'Vérifiée {when}', 'Geprüft {when}', 'فُحص {when}'],
  'Not checked yet': ['Aún no comprobada', 'Pas encore vérifiée', 'Noch nicht geprüft', 'لم يُفحص بعد'],
  'What was entered': ['Lo que se introdujo', 'Ce qui a été saisi', 'Was eingegeben wurde', 'ما تم إدخاله'],
  'Saved (hidden)': ['Guardado (oculto)', 'Enregistré (masqué)', 'Gespeichert (verborgen)', 'محفوظ (مخفي)'],
  '{when} by {name}': ['{when} por {name}', '{when} par {name}', '{when} von {name}', '{when} بواسطة {name}'],
  '{name}’s mailbox': ['Buzón de {name}', 'Boîte mail de {name}', 'Postfach von {name}', 'بريد {name}'],
  'Test now': ['Probar ahora', 'Tester maintenant', 'Jetzt testen', 'اختبر الآن'],
  'Open in Calls': ['Abrir en Llamadas', 'Ouvrir dans Appels', 'In Anrufe öffnen', 'افتح في المكالمات'],
  'Open mail settings': ['Abrir ajustes de correo', 'Ouvrir les réglages de messagerie', 'E-Mail-Einstellungen öffnen', 'افتح إعدادات البريد'],

  // Panel
  'Make changes here. Close the panel to go back to your connections.': [
    'Haz los cambios aquí. Cierra el panel para volver a tus conexiones.',
    'Faites vos modifications ici. Fermez le panneau pour revenir à vos connexions.',
    'Nehmen Sie hier Änderungen vor. Schließen Sie das Fenster, um zu Ihren Verbindungen zurückzukehren.',
    'أجرِ التغييرات هنا. أغلق اللوحة للعودة إلى اتصالاتك.',
  ],
  'Your own AI keys': ['Tus propias claves de IA', 'Vos propres clés d’IA', 'Ihre eigenen KI-Schlüssel', 'مفاتيح الذكاء الاصطناعي الخاصة بك'],
  'API keys and Zapier': ['Claves de API y Zapier', 'Clés d’API et Zapier', 'API-Schlüssel und Zapier', 'مفاتيح API وZapier'],
  'Outgoing webhooks': ['Webhooks salientes', 'Webhooks sortants', 'Ausgehende Webhooks', 'Webhooks الصادرة'],
  'Email server (SMTP)': ['Servidor de correo (SMTP)', 'Serveur de messagerie (SMTP)', 'E-Mail-Server (SMTP)', 'خادم البريد (SMTP)'],
  'Pick what you want to connect. Each one opens its own short form: enter the details, test, done.': [
    'Elige qué quieres conectar. Cada uno abre su propio formulario breve: introduce los datos, prueba y listo.',
    'Choisissez ce que vous voulez connecter. Chacun ouvre son propre formulaire court : saisissez les informations, testez, c’est fait.',
    'Wählen Sie, was Sie verbinden möchten. Jedes öffnet sein eigenes kurzes Formular: Angaben eingeben, testen, fertig.',
    'اختر ما تريد ربطه. يفتح كل منها نموذجًا قصيرًا خاصًا به: أدخل البيانات واختبر وانتهيت.',
  ],
  'Search, e.g. SMTP, WhatsApp, HubSpot': ['Buscar, p. ej. SMTP, WhatsApp, HubSpot', 'Rechercher, p. ex. SMTP, WhatsApp, HubSpot', 'Suchen, z. B. SMTP, WhatsApp, HubSpot', 'ابحث، مثل SMTP أو WhatsApp أو HubSpot'],
  'Back to Integrations': ['Volver a Integraciones', 'Retour aux intégrations', 'Zurück zu Integrationen', 'العودة إلى التكاملات'],

  // What was entered (labels the server sends)
  Server: ['Servidor', 'Serveur', 'Server', 'الخادم'],
  'Sends from': ['Envía desde', 'Envoie depuis', 'Sendet von', 'يُرسل من'],
  'Signed in with': ['Sesión iniciada con', 'Connecté avec', 'Angemeldet mit', 'تم تسجيل الدخول باستخدام'],
  'Sign-in': ['Inicio de sesión', 'Connexion', 'Anmeldung', 'تسجيل الدخول'],
  'Incoming mail (IMAP)': ['Correo entrante (IMAP)', 'Courrier entrant (IMAP)', 'Eingehende E-Mails (IMAP)', 'البريد الوارد (IMAP)'],
  'Outgoing mail (SMTP)': ['Correo saliente (SMTP)', 'Courrier sortant (SMTP)', 'Ausgehende E-Mails (SMTP)', 'البريد الصادر (SMTP)'],
  'Shared SampForce AI as backup': ['IA compartida de SampForce como respaldo', 'IA partagée de SampForce en secours', 'Gemeinsame SampForce-KI als Reserve', 'ذكاء SampForce المشترك كاحتياطي'],
  'Phone number ID': ['ID del número de teléfono', 'ID du numéro de téléphone', 'Telefonnummer-ID', 'معرّف رقم الهاتف'],
  'Business account ID': ['ID de la cuenta empresarial', 'ID du compte professionnel', 'Business-Konto-ID', 'معرّف الحساب التجاري'],
  'Access token and app secret': ['Token de acceso y secreto de la app', 'Jeton d’accès et secret de l’application', 'Zugriffstoken und App-Geheimnis', 'رمز الوصول وسر التطبيق'],
  'Callback address': ['Dirección de retorno', 'Adresse de rappel', 'Callback-Adresse', 'عنوان الاستدعاء'],
  'Incoming messages address': ['Dirección de mensajes entrantes', 'Adresse des messages entrants', 'Adresse für eingehende Nachrichten', 'عنوان الرسائل الواردة'],
  'Auth token': ['Token de autenticación', 'Jeton d’authentification', 'Auth-Token', 'رمز المصادقة'],
  'Account type': ['Tipo de cuenta', 'Type de compte', 'Kontotyp', 'نوع الحساب'],
  'Account ID': ['ID de cuenta', 'ID du compte', 'Konto-ID', 'معرّف الحساب'],
  'Keys and webhook secret': ['Claves y secreto del webhook', 'Clés et secret du webhook', 'Schlüssel und Webhook-Geheimnis', 'المفاتيح وسر الـ webhook'],
  'SampBidx address': ['Dirección de SampBidx', 'Adresse SampBidx', 'SampBidx-Adresse', 'عنوان SampBidx'],
  'Caller phone': ['Teléfono del que llama', 'Téléphone de l’appelant', 'Anrufertelefon', 'هاتف المتصل'],
  Keys: ['Claves', 'Clés', 'Schlüssel', 'المفاتيح'],
  'Signing secret': ['Secreto de firma', 'Secret de signature', 'Signaturgeheimnis', 'سر التوقيع'],
  'Address the provider posts to': ['Dirección a la que envía el proveedor', 'Adresse où le fournisseur envoie', 'Adresse, an die der Anbieter sendet', 'العنوان الذي يرسل إليه المزوّد'],

  // Notes the server sends
  'A personal mailbox: only its owner can read its mail.': [
    'Un buzón personal: solo su propietario puede leer su correo.',
    'Une boîte mail personnelle : seul son propriétaire peut lire ses messages.',
    'Ein persönliches Postfach: Nur sein Inhaber kann die E-Mails lesen.',
    'بريد شخصي: لا يقرأ رسائله إلا صاحبه.',
  ],
  'Prepared for you. Add the keys and test it to switch it on.': [
    'Preparada para ti. Añade las claves y pruébala para activarla.',
    'Préparée pour vous. Ajoutez les clés et testez-la pour l’activer.',
    'Für Sie vorbereitet. Fügen Sie die Schlüssel hinzu und testen Sie sie, um sie einzuschalten.',
    'تم تجهيزه لك. أضف المفاتيح واختبره لتفعيله.',
  ],
  'Waiting for Meta’s first message: add the callback address and verify token in your Meta app.': [
    'Esperando el primer mensaje de Meta: añade la dirección de retorno y el token de verificación en tu app de Meta.',
    'En attente du premier message de Meta : ajoutez l’adresse de rappel et le jeton de vérification dans votre application Meta.',
    'Warten auf die erste Nachricht von Meta: Tragen Sie Callback-Adresse und Verify-Token in Ihrer Meta-App ein.',
    'بانتظار أول رسالة من Meta: أضف عنوان الاستدعاء ورمز التحقق في تطبيق Meta.',
  ],
  'Waiting for Twilio’s first incoming message: set the incoming address on your number.': [
    'Esperando el primer mensaje entrante de Twilio: configura la dirección de entrada en tu número.',
    'En attente du premier message entrant de Twilio : définissez l’adresse entrante sur votre numéro.',
    'Warten auf die erste eingehende Nachricht von Twilio: Hinterlegen Sie die Eingangsadresse bei Ihrer Nummer.',
    'بانتظار أول رسالة واردة من Twilio: اضبط عنوان الوارد على رقمك.',
  ],
  'No payment confirmation has arrived yet: add the webhook address in your provider’s dashboard.': [
    'Aún no ha llegado ninguna confirmación de pago: añade la dirección del webhook en el panel de tu proveedor.',
    'Aucune confirmation de paiement n’est encore arrivée : ajoutez l’adresse du webhook dans le tableau de bord de votre fournisseur.',
    'Es ist noch keine Zahlungsbestätigung eingegangen: Tragen Sie die Webhook-Adresse im Dashboard Ihres Anbieters ein.',
    'لم يصل أي تأكيد دفع بعد: أضف عنوان الـ webhook في لوحة تحكم المزوّد.',
  ],
  'Status updates start when SampBidx sends its first signed callback.': [
    'Las actualizaciones de estado empiezan cuando SampBidx envía su primer aviso firmado.',
    'Les mises à jour de statut commencent quand SampBidx envoie son premier rappel signé.',
    'Statusmeldungen beginnen, sobald SampBidx den ersten signierten Callback sendet.',
    'تبدأ تحديثات الحالة عندما يرسل SampBidx أول استدعاء موقّع.',
  ],
} as const satisfies PhraseTable;
