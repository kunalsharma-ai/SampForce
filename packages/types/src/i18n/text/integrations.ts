import type { TextTable } from '../catalogue';

/**
 * Messages about company integrations (ADR 0105): the Console grants permission, each company's Super Workspace
 * connects, including company sign-ins (Microsoft 365, Google Workspace), the company dialer and Website Enquiry.
 */
export const integrationsText = {
  'The Dialer integration is not included in your current plan. Contact your administrator.': [
    'La integración Marcador no está incluida en tu plan actual. Contacta con tu administrador.',
    'L’intégration Composeur n’est pas incluse dans votre offre actuelle. Contactez votre administrateur.',
    'Die Dialer-Integration ist in Ihrem aktuellen Tarif nicht enthalten. Wenden Sie sich an Ihren Administrator.',
    'تكامل برنامج الاتصال غير مشمول في خطتك الحالية. تواصل مع المسؤول.',
  ],
  'Company dialers are connected by your organisation’s Super Workspace admin.': [
    'Los marcadores de la empresa los conecta el administrador del Super Workspace de tu organización.',
    'Les composeurs de l’entreprise sont connectés par l’administrateur du Super Workspace de votre organisation.',
    'Firmen-Dialer verbindet der Super-Workspace-Administrator Ihrer Organisation.',
    'يربط مسؤول Super Workspace في مؤسستك برامج الاتصال الخاصة بالشركة.',
  ],
  'Company connections are not available.': [
    'Las conexiones de la empresa no están disponibles.',
    'Les connexions de l’entreprise ne sont pas disponibles.',
    'Firmenverbindungen sind nicht verfügbar.',
    'اتصالات الشركة غير متاحة.',
  ],
  '{name} is not connected for your organisation yet. Ask your Super Workspace admin to connect {app} under API & Integrations.': [
    '{name} aún no está conectado para tu organización. Pide al administrador del Super Workspace que conecte {app} en API e integraciones.',
    '{name} n’est pas encore connecté pour votre organisation. Demandez à l’administrateur du Super Workspace de connecter {app} dans API et intégrations.',
    '{name} ist für Ihre Organisation noch nicht verbunden. Bitten Sie Ihren Super-Workspace-Administrator, {app} unter API & Integrationen zu verbinden.',
    '{name} غير مرتبط بمؤسستك بعد. اطلب من مسؤول Super Workspace ربط {app} من واجهات API والتكاملات.',
  ],
  '{name} is connected with keys, not by signing in.': [
    '{name} se conecta con claves, no iniciando sesión.',
    '{name} se connecte avec des clés, pas par connexion à un compte.',
    '{name} wird mit Schlüsseln verbunden, nicht per Anmeldung.',
    'يُربط {name} بالمفاتيح، لا بتسجيل الدخول.',
  ],
  'That connection is for another integration.': [
    'Esa conexión es de otra integración.',
    'Cette connexion appartient à une autre intégration.',
    'Diese Verbindung gehört zu einer anderen Integration.',
    'هذا الاتصال خاص بتكامل آخر.',
  ],
  'Enter your app’s client secret too, or leave the client ID empty to use SampForce’s app.': [
    'Introduce también el secreto de cliente de tu aplicación, o deja vacío el ID de cliente para usar la aplicación de SampForce.',
    'Saisissez aussi le secret client de votre application, ou laissez l’ID client vide pour utiliser l’application de SampForce.',
    'Geben Sie auch das Client-Secret Ihrer App ein, oder lassen Sie die Client-ID leer, um die App von SampForce zu verwenden.',
    'أدخل أيضًا سر العميل لتطبيقك، أو اترك معرّف العميل فارغًا لاستخدام تطبيق SampForce.',
  ],
  'SampForce’s {provider} sign-in is not set up on this server yet. Enter your company’s own {app} app below, or ask SampForce to add its {provider2} app keys (Console > Providers).': [
    'El inicio de sesión de {provider} de SampForce aún no está configurado en este servidor. Introduce abajo la aplicación {app} propia de tu empresa, o pide a SampForce que añada las claves de su aplicación de {provider2} (Consola > Proveedores).',
    'La connexion {provider} de SampForce n’est pas encore configurée sur ce serveur. Saisissez ci-dessous l’application {app} de votre entreprise, ou demandez à SampForce d’ajouter les clés de son application {provider2} (Console > Fournisseurs).',
    'Die {provider}-Anmeldung von SampForce ist auf diesem Server noch nicht eingerichtet. Geben Sie unten die eigene {app}-App Ihres Unternehmens ein, oder bitten Sie SampForce, die Schlüssel seiner {provider2}-App hinzuzufügen (Konsole > Anbieter).',
    'لم يُعدّ تسجيل الدخول عبر {provider} الخاص بـ SampForce على هذا الخادم بعد. أدخل تطبيق {app} الخاص بشركتك أدناه، أو اطلب من SampForce إضافة مفاتيح تطبيق {provider2} (وحدة التحكم > المزوّدون).',
  ],
  'The sign-in was cancelled at {provider}.': [
    'El inicio de sesión se canceló en {provider}.',
    'La connexion a été annulée chez {provider}.',
    'Die Anmeldung wurde bei {provider} abgebrochen.',
    'أُلغي تسجيل الدخول لدى {provider}.',
  ],
  '{provider} did not finish the sign-in ({reason}).': [
    '{provider} no completó el inicio de sesión ({reason}).',
    '{provider} n’a pas terminé la connexion ({reason}).',
    '{provider} hat die Anmeldung nicht abgeschlossen ({reason}).',
    'لم يُكمل {provider} تسجيل الدخول ({reason}).',
  ],
  'No sign-in saved.': ['No hay ningún inicio de sesión guardado.', 'Aucune connexion enregistrée.', 'Keine Anmeldung gespeichert.', 'لا يوجد تسجيل دخول محفوظ.'],
  'No refresh token saved.': ['No hay ningún token de actualización guardado.', 'Aucun jeton d’actualisation enregistré.', 'Kein Aktualisierungstoken gespeichert.', 'لا يوجد رمز تحديث محفوظ.'],
  'Your organisation has reached its limit of {count} for {name}. Disconnect one first, or contact your administrator for more.': [
    'Tu organización alcanzó su límite de {count} para {name}. Desconecta una primero o contacta con tu administrador para obtener más.',
    'Votre organisation a atteint sa limite de {count} pour {name}. Déconnectez-en une d’abord, ou contactez votre administrateur pour en obtenir plus.',
    'Ihre Organisation hat ihr Limit von {count} für {name} erreicht. Trennen Sie zuerst eine Verbindung, oder wenden Sie sich für mehr an Ihren Administrator.',
    'بلغت مؤسستك حدها البالغ {count} لـ {name}. افصل اتصالًا أولًا، أو تواصل مع المسؤول للحصول على المزيد.',
  ],
  'Connect it first.': ['Conéctalo primero.', 'Connectez-le d’abord.', 'Verbinden Sie es zuerst.', 'اربطه أولًا.'],
  'Sign-in connections cannot be tested right now.': [
    'Las conexiones con inicio de sesión no se pueden probar ahora.',
    'Les connexions par compte ne peuvent pas être testées pour le moment.',
    'Anmeldeverbindungen können gerade nicht getestet werden.',
    'لا يمكن اختبار اتصالات تسجيل الدخول الآن.',
  ],
  'This website is not connected in SampForce. Connect it under API & Integrations > Website enquiries.': [
    'Este sitio web no está conectado en SampForce. Conéctalo en API e integraciones > Consultas del sitio web.',
    'Ce site web n’est pas connecté dans SampForce. Connectez-le dans API et intégrations > Demandes du site web.',
    'Diese Website ist in SampForce nicht verbunden. Verbinden Sie sie unter API & Integrationen > Website-Anfragen.',
    'هذا الموقع غير مرتبط في SampForce. اربطه من واجهات API والتكاملات > استفسارات الموقع.',
  ],
  'Add the webhook signing secret to the Website enquiries connection in SampForce.': [
    'Añade el secreto de firma del webhook a la conexión de Consultas del sitio web en SampForce.',
    'Ajoutez le secret de signature du webhook à la connexion Demandes du site web dans SampForce.',
    'Fügen Sie das Webhook-Signaturgeheimnis der Verbindung Website-Anfragen in SampForce hinzu.',
    'أضف سر توقيع الـ webhook إلى اتصال استفسارات الموقع في SampForce.',
  ],
  // Mail: your own mailbox over IMAP and SMTP (ADR 0111).
  'Connect your mailbox before sending email: Mail > Connect your mailbox (Outlook, Gmail or any IMAP mailbox), or Google / Microsoft 365 under Integrations.': [
    'Conecta tu buzón antes de enviar correos: Correo > Conecta tu buzón (Outlook, Gmail o cualquier buzón IMAP), o Google / Microsoft 365 en Integraciones.',
    'Connectez votre boîte mail avant d’envoyer des e-mails : Messagerie > Connectez votre boîte mail (Outlook, Gmail ou toute boîte IMAP), ou Google / Microsoft 365 dans Intégrations.',
    'Verbinden Sie Ihr Postfach, bevor Sie E-Mails senden: Mail > Postfach verbinden (Outlook, Gmail oder jedes IMAP-Postfach) oder Google / Microsoft 365 unter Integrationen.',
    'اربط صندوق بريدك قبل إرسال الرسائل: البريد > اربط صندوق بريدك (Outlook أو Gmail أو أي صندوق IMAP)، أو Google / Microsoft 365 من التكاملات.',
  ],
  'Connect your mailbox first (Mail > Connect your mailbox).': [
    'Primero conecta tu buzón (Correo > Conecta tu buzón).',
    'Connectez d’abord votre boîte mail (Messagerie > Connectez votre boîte mail).',
    'Verbinden Sie zuerst Ihr Postfach (Mail > Postfach verbinden).',
    'اربط صندوق بريدك أولًا (البريد > اربط صندوق بريدك).',
  ],
  'Microsoft sign-in is not set up for your organisation yet. Ask your Super Workspace admin to connect Microsoft 365 under API & Integrations.': [
    'El inicio de sesión de Microsoft aún no está configurado para tu organización. Pide al administrador de tu Super Workspace que conecte Microsoft 365 en API e integraciones.',
    'La connexion Microsoft n’est pas encore configurée pour votre organisation. Demandez à l’administrateur de votre Super Workspace de connecter Microsoft 365 dans API et intégrations.',
    'Die Microsoft-Anmeldung ist für Ihre Organisation noch nicht eingerichtet. Bitten Sie Ihren Super-Workspace-Admin, Microsoft 365 unter API & Integrationen zu verbinden.',
    'لم يُعدّ تسجيل الدخول إلى Microsoft لمؤسستك بعد. اطلب من مسؤول Super Workspace ربط Microsoft 365 من قسم API والتكاملات.',
  ],
  'Email to a server on the internet must be encrypted: choose SSL/TLS or STARTTLS. No encryption is only allowed for a private server the operator approved.': [
    'El correo hacia un servidor en internet debe ir cifrado: elige SSL/TLS o STARTTLS. Sin cifrado solo se permite para un servidor privado aprobado por el operador.',
    'Les e-mails vers un serveur sur internet doivent être chiffrés : choisissez SSL/TLS ou STARTTLS. L’absence de chiffrement n’est autorisée que pour un serveur privé approuvé par l’opérateur.',
    'E-Mails an einen Server im Internet müssen verschlüsselt sein: Wählen Sie SSL/TLS oder STARTTLS. Ohne Verschlüsselung nur für einen vom Betreiber freigegebenen privaten Server.',
    'يجب تشفير البريد المرسل إلى خادم على الإنترنت: اختر SSL/TLS أو STARTTLS. لا يُسمح بعدم التشفير إلا لخادم خاص وافق عليه المشغّل.',
  ],
  'Mail stopped for {email}': ['El correo se detuvo para {email}', 'La messagerie s’est arrêtée pour {email}', 'Mail für {email} angehalten', 'توقف البريد لـ {email}'],
  'That email is no longer in your mailbox.': ['Ese correo ya no está en tu buzón.', 'Cet e-mail n’est plus dans votre boîte.', 'Diese E-Mail ist nicht mehr in Ihrem Postfach.', 'لم تعد هذه الرسالة في صندوق بريدك.'],
  'That attachment is not in the email any more.': ['Ese adjunto ya no está en el correo.', 'Cette pièce jointe n’est plus dans l’e-mail.', 'Dieser Anhang ist nicht mehr in der E-Mail.', 'لم يعد هذا المرفق في الرسالة.'],
  'Attachments come to {size} MB; the limit is {limit} MB per email.': [
    'Los adjuntos suman {size} MB; el límite es {limit} MB por correo.',
    'Les pièces jointes font {size} Mo ; la limite est de {limit} Mo par e-mail.',
    'Die Anhänge haben {size} MB; das Limit liegt bei {limit} MB pro E-Mail.',
    'حجم المرفقات {size} ميغابايت؛ والحد {limit} ميغابايت لكل رسالة.',
  ],
  'Your Microsoft sign-in expired. Sign in with Microsoft again on the Mail settings page.': [
    'Tu inicio de sesión de Microsoft caducó. Vuelve a iniciar sesión con Microsoft en Ajustes de correo.',
    'Votre connexion Microsoft a expiré. Reconnectez-vous avec Microsoft dans les réglages de la messagerie.',
    'Ihre Microsoft-Anmeldung ist abgelaufen. Melden Sie sich in den Mail-Einstellungen erneut mit Microsoft an.',
    'انتهت صلاحية تسجيل دخولك إلى Microsoft. سجّل الدخول مجددًا في إعدادات البريد.',
  ],
  'That folder is no longer in your mailbox.': ['Esa carpeta ya no está en tu buzón.', 'Ce dossier n’est plus dans votre boîte.', 'Dieser Ordner ist nicht mehr in Ihrem Postfach.', 'لم يعد هذا المجلد في صندوق بريدك.'],
  'Enter a server name such as imap.example.com': ['Introduce un nombre de servidor como imap.example.com', 'Saisissez un nom de serveur comme imap.example.com', 'Geben Sie einen Servernamen wie imap.example.com ein', 'أدخل اسم خادم مثل imap.example.com'],
  'Enter the server name': ['Introduce el nombre del servidor', 'Saisissez le nom du serveur', 'Geben Sie den Servernamen ein', 'أدخل اسم الخادم'],
  'At most 100 people': ['Como máximo 100 personas', '100 personnes au maximum', 'Höchstens 100 Personen', '100 شخص كحد أقصى'],
  'Check the email addresses': ['Revisa las direcciones de correo', 'Vérifiez les adresses e-mail', 'Prüfen Sie die E-Mail-Adressen', 'تحقّق من عناوين البريد'],
  'Write a subject or a message': ['Escribe un asunto o un mensaje', 'Saisissez un objet ou un message', 'Schreiben Sie einen Betreff oder eine Nachricht', 'اكتب موضوعًا أو رسالة'],
  'Enter your email address': ['Introduce tu dirección de correo', 'Saisissez votre adresse e-mail', 'Geben Sie Ihre E-Mail-Adresse ein', 'أدخل عنوان بريدك الإلكتروني'],
  'Add at least one recipient': ['Añade al menos un destinatario', 'Ajoutez au moins un destinataire', 'Fügen Sie mindestens einen Empfänger hinzu', 'أضف مستلمًا واحدًا على الأقل'],
  'Too many plans.': ['Demasiados planes.', 'Trop d’offres.', 'Zu viele Tarife.', 'خطط كثيرة جدًا.'],
} satisfies TextTable;
