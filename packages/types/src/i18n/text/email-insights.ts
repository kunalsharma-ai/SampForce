import type { TextTable } from '../catalogue';

/** Email Insights (ADR 0115, 2026-12-09 upgrade): the API's messages and the text it stores. */
export const emailInsightsText = {
  'No emails in this campaign yet.': ['Todavía no hay correos en esta campaña.', 'Aucun e-mail dans cette campagne pour l’instant.', 'Noch keine E-Mails in dieser Kampagne.', 'لا توجد رسائل في هذه الحملة بعد.'],
  'This reply was already handled.': ['Esta respuesta ya se gestionó.', 'Cette réponse a déjà été traitée.', 'Diese Antwort wurde bereits bearbeitet.', 'تمت معالجة هذا الرد بالفعل.'],
  'This address is not on the do-not-email list.': ['Esta dirección no está en la lista de no enviar correos.', 'Cette adresse ne figure pas sur la liste d’exclusion des e-mails.', 'Diese Adresse steht nicht auf der Sperrliste für E-Mails.', 'هذا العنوان غير مدرج في قائمة عدم المراسلة.'],
  'This person unsubscribed or reported spam. Say why they may be emailed again (for example, they asked to opt back in).': [
    'Esta persona se dio de baja o denunció spam. Indica por qué se le puede volver a escribir (por ejemplo, pidió volver a suscribirse).',
    'Cette personne s’est désabonnée ou a signalé un spam. Indiquez pourquoi elle peut de nouveau recevoir des e-mails (par exemple, elle a demandé à se réabonner).',
    'Diese Person hat sich abgemeldet oder Spam gemeldet. Geben Sie an, warum sie wieder angeschrieben werden darf (z. B. hat sie um erneute Anmeldung gebeten).',
    'ألغى هذا الشخص الاشتراك أو أبلغ عن رسالة مزعجة. اذكر سبب جواز مراسلته مجددًا (مثلًا طلب إعادة الاشتراك).',
  ],
  'Found in Outlook’s Sent Items.': ['Encontrado en Elementos enviados de Outlook.', 'Trouvé dans les Éléments envoyés d’Outlook.', 'In den gesendeten Elementen von Outlook gefunden.', 'وُجد في العناصر المرسلة في Outlook.'],
  'Found in Gmail’s sent mail.': ['Encontrado en Enviados de Gmail.', 'Trouvé dans les messages envoyés de Gmail.', 'In den gesendeten Nachrichten von Gmail gefunden.', 'وُجد في البريد المرسل في Gmail.'],
  'Reported by the recipient’s mail provider (feedback loop).': ['Notificado por el proveedor de correo del destinatario (bucle de comentarios).', 'Signalé par le fournisseur de messagerie du destinataire (boucle de rétroaction).', 'Vom E-Mail-Anbieter des Empfängers gemeldet (Feedback-Schleife).', 'أبلغ عنه مزوّد بريد المستلم (حلقة الملاحظات).'],
  'Asked by email to unsubscribe.': ['Pidió la baja por correo.', 'A demandé par e-mail à se désabonner.', 'Hat per E-Mail um Abmeldung gebeten.', 'طلب إلغاء الاشتراك عبر البريد.'],
} satisfies TextTable;

/** Email Insights alerts, stored in English and translated when opened. */
export const emailInsightsNotifications = {
  'Your email could not be sent': ['No se pudo enviar tu correo', 'Votre e-mail n’a pas pu être envoyé', 'Ihre E-Mail konnte nicht gesendet werden', 'تعذّر إرسال رسالتك'],
  '{name} replied to your email': ['{name} respondió a tu correo', '{name} a répondu à votre e-mail', '{name} hat auf Ihre E-Mail geantwortet', 'ردّ {name} على رسالتك'],
  '{name} clicked a link in your email': ['{name} hizo clic en un enlace de tu correo', '{name} a cliqué sur un lien de votre e-mail', '{name} hat auf einen Link in Ihrer E-Mail geklickt', 'نقر {name} على رابط في رسالتك'],
  '{name} reported your email as spam': ['{name} marcó tu correo como spam', '{name} a signalé votre e-mail comme spam', '{name} hat Ihre E-Mail als Spam gemeldet', 'أبلغ {name} عن رسالتك كرسالة مزعجة'],
  'High bounce rate: {rate}% of {sent} emails in the last 24 hours': [
    'Tasa de rebote alta: {rate}% de {sent} correos en las últimas 24 horas',
    'Taux de rebond élevé : {rate} % de {sent} e-mails ces dernières 24 heures',
    'Hohe Bounce-Rate: {rate} % von {sent} E-Mails in den letzten 24 Stunden',
    'معدل ارتداد مرتفع: {rate}% من {sent} رسالة خلال آخر 24 ساعة',
  ],
  'Check the addresses in the Email Verifier and your sender domain under Deliverability before sending more.': [
    'Revisa las direcciones en el Verificador de correo y tu dominio de envío en Entregabilidad antes de enviar más.',
    'Vérifiez les adresses dans le Vérificateur d’e-mails et votre domaine d’envoi dans Délivrabilité avant d’envoyer davantage.',
    'Prüfen Sie die Adressen im E-Mail-Prüfer und Ihre Absenderdomain unter Zustellbarkeit, bevor Sie mehr senden.',
    'تحقق من العناوين في مدقق البريد ومن نطاق الإرسال في قسم قابلية التسليم قبل إرسال المزيد.',
  ],
} satisfies TextTable;
