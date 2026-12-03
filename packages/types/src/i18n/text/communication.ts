import type { TextTable } from '../catalogue';

/** Communication Settings (ADR 0116): the API's messages about shared email accounts, connections and permissions. */
export const communicationText = {
  // Not found
  'Email account not found.': ['Cuenta de correo no encontrada.', 'Compte de messagerie introuvable.', 'E-Mail-Konto nicht gefunden.', 'حساب البريد غير موجود.'],
  'Connection not found.': ['Conexión no encontrada.', 'Connexion introuvable.', 'Verbindung nicht gefunden.', 'الاتصال غير موجود.'],
  'SMTP connection not found.': ['Conexión SMTP no encontrada.', 'Connexion SMTP introuvable.', 'SMTP-Verbindung nicht gefunden.', 'اتصال SMTP غير موجود.'],
  'IMAP connection not found.': ['Conexión IMAP no encontrada.', 'Connexion IMAP introuvable.', 'IMAP-Verbindung nicht gefunden.', 'اتصال IMAP غير موجود.'],
  'Mailbox not found.': ['Buzón no encontrado.', 'Boîte aux lettres introuvable.', 'Postfach nicht gefunden.', 'صندوق البريد غير موجود.'],
  'Access not found.': ['Acceso no encontrado.', 'Accès introuvable.', 'Zugriff nicht gefunden.', 'الوصول غير موجود.'],

  // Accounts and connections
  'This account is private to one person. Make it shared first.': ['Esta cuenta es privada de una persona. Compártela primero.', 'Ce compte est privé à une seule personne. Rendez-le partagé d’abord.', 'Dieses Konto gehört nur einer Person. Machen Sie es zuerst gemeinsam nutzbar.', 'هذا الحساب خاص بشخص واحد. اجعله مشتركًا أولًا.'],
  'Activate the connection first.': ['Activa primero la conexión.', 'Activez d’abord la connexion.', 'Aktivieren Sie zuerst die Verbindung.', 'فعّل الاتصال أولًا.'],
  'Signed in. It works.': ['Sesión iniciada. Funciona.', 'Connecté. Ça marche.', 'Angemeldet. Es funktioniert.', 'تم تسجيل الدخول. يعمل.'],
  'Enter a server name such as smtp.example.com': ['Escribe un nombre de servidor como smtp.example.com', 'Saisissez un nom de serveur comme smtp.example.com', 'Geben Sie einen Servernamen wie smtp.example.com ein', 'أدخل اسم خادم مثل smtp.example.com'],
  'Give the connection a name': ['Ponle un nombre a la conexión', 'Donnez un nom à la connexion', 'Geben Sie der Verbindung einen Namen', 'أعطِ الاتصال اسمًا'],
  'Choose how often to check': ['Elige cada cuánto comprobar', 'Choisissez la fréquence de vérification', 'Wählen Sie, wie oft geprüft wird', 'اختر عدد مرات التحقق'],
  'Give the account a name': ['Ponle un nombre a la cuenta', 'Donnez un nom au compte', 'Geben Sie dem Konto einen Namen', 'أعطِ الحساب اسمًا'],

  // Mail with shared accounts
  'Connect your mailbox first (Mail > Connect your mailbox), or ask your administrator to share an email account with you.': ['Conecta primero tu buzón (Correo > Conectar tu buzón) o pide a tu administrador que comparta una cuenta de correo contigo.', 'Connectez d’abord votre boîte (Messagerie > Connecter votre boîte) ou demandez à votre administrateur de partager un compte de messagerie avec vous.', 'Verbinden Sie zuerst Ihr Postfach (Mail > Postfach verbinden) oder bitten Sie Ihren Administrator, ein E-Mail-Konto mit Ihnen zu teilen.', 'اربط صندوق بريدك أولًا (البريد > ربط صندوق بريدك) أو اطلب من المسؤول مشاركة حساب بريد معك.'],
  'That mailbox is not shared with you.': ['Ese buzón no está compartido contigo.', 'Cette boîte n’est pas partagée avec vous.', 'Dieses Postfach ist nicht mit Ihnen geteilt.', 'صندوق البريد هذا غير مشترك معك.'],
  'That sending account is not shared with you.': ['Esa cuenta de envío no está compartida contigo.', 'Ce compte d’envoi n’est pas partagé avec vous.', 'Dieses Versandkonto ist nicht mit Ihnen geteilt.', 'حساب الإرسال هذا غير مشترك معك.'],
  '{name} is switched off in Communication Settings.': ['{name} está desactivada en Ajustes de comunicación.', '{name} est désactivé dans Paramètres de communication.', '{name} ist in den Kommunikationseinstellungen ausgeschaltet.', '{name} متوقف في إعدادات التواصل.'],
  '{name} has no inbox (IMAP) connection: it can only send.': ['{name} no tiene conexión de bandeja de entrada (IMAP): solo puede enviar.', '{name} n’a pas de connexion de réception (IMAP) : il peut seulement envoyer.', '{name} hat keine Posteingangsverbindung (IMAP): es kann nur senden.', 'لا يملك {name} اتصال وارد (IMAP): يمكنه الإرسال فقط.'],
  'The inbox of {name} is switched off in Communication Settings.': ['La bandeja de entrada de {name} está desactivada en Ajustes de comunicación.', 'La réception de {name} est désactivée dans Paramètres de communication.', 'Der Posteingang von {name} ist in den Kommunikationseinstellungen ausgeschaltet.', 'صندوق الوارد لـ {name} متوقف في إعدادات التواصل.'],
  'The inbox of {name} is signed out.': ['La bandeja de entrada de {name} ha cerrado sesión.', 'La réception de {name} est déconnectée.', 'Der Posteingang von {name} ist abgemeldet.', 'تم تسجيل خروج صندوق الوارد لـ {name}.'],
  'You may not {action} in {name}. Ask your administrator if you need to.': ['No puedes {action} en {name}. Pídeselo a tu administrador si lo necesitas.', 'Vous ne pouvez pas {action} dans {name}. Demandez à votre administrateur si besoin.', 'Sie dürfen in {name} nicht {action}. Fragen Sie Ihren Administrator, wenn Sie das brauchen.', 'لا يمكنك {action} في {name}. اطلب ذلك من المسؤول إن احتجت.'],
  'You may not send from {name}.': ['No puedes enviar desde {name}.', 'Vous ne pouvez pas envoyer depuis {name}.', 'Sie dürfen nicht von {name} senden.', 'لا يمكنك الإرسال من {name}.'],
  '{name} has no sending (SMTP) connection.': ['{name} no tiene conexión de envío (SMTP).', '{name} n’a pas de connexion d’envoi (SMTP).', '{name} hat keine Versandverbindung (SMTP).', 'لا يملك {name} اتصال إرسال (SMTP).'],
  'Sending from {name} is switched off in Communication Settings.': ['El envío desde {name} está desactivado en Ajustes de comunicación.', 'L’envoi depuis {name} est désactivé dans Paramètres de communication.', 'Das Senden von {name} ist in den Kommunikationseinstellungen ausgeschaltet.', 'الإرسال من {name} متوقف في إعدادات التواصل.'],
  'The mailbox this account sends with is signed out.': ['El buzón con el que envía esta cuenta ha cerrado sesión.', 'La boîte utilisée par ce compte pour envoyer est déconnectée.', 'Das Postfach, mit dem dieses Konto sendet, ist abgemeldet.', 'تم تسجيل خروج صندوق البريد الذي يرسل به هذا الحساب.'],
  'Your Super Workspace administrator suspended this mailbox in Communication Settings. Ask them to activate it.': ['El administrador de tu espacio Super suspendió este buzón en Ajustes de comunicación. Pídele que lo active.', 'L’administrateur de votre espace Super a suspendu cette boîte dans Paramètres de communication. Demandez-lui de l’activer.', 'Der Administrator Ihres Super-Arbeitsbereichs hat dieses Postfach in den Kommunikationseinstellungen gesperrt. Bitten Sie ihn, es zu aktivieren.', 'علّق مسؤول مساحتك الرئيسية صندوق البريد هذا في إعدادات التواصل. اطلب منه تفعيله.'],
} satisfies TextTable;
