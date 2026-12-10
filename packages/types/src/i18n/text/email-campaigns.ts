import type { TextTable } from '../catalogue';

/** Email campaigns in batches (ADR 0132): the API's messages. */
export const emailCampaignText = {
  'This campaign has been launched. Pause it to change its future schedule.': ['Esta campaña ya se lanzó. Páusala para cambiar su programación futura.', 'Cette campagne a été lancée. Mettez-la en pause pour modifier son planning à venir.', 'Diese Kampagne wurde gestartet. Pausieren Sie sie, um den künftigen Zeitplan zu ändern.', 'تم إطلاق هذه الحملة. أوقفها مؤقتًا لتغيير جدولها القادم.'],
  'This campaign has already been launched.': ['Esta campaña ya se lanzó.', 'Cette campagne a déjà été lancée.', 'Diese Kampagne wurde bereits gestartet.', 'تم إطلاق هذه الحملة بالفعل.'],
  'The sending account is not ready.': ['La cuenta de envío no está lista.', 'Le compte d’envoi n’est pas prêt.', 'Das Versandkonto ist nicht bereit.', 'حساب الإرسال غير جاهز.'],
  'Only a scheduled or running campaign can be paused.': ['Solo se puede pausar una campaña programada o en curso.', 'Seule une campagne planifiée ou en cours peut être mise en pause.', 'Nur eine geplante oder laufende Kampagne kann pausiert werden.', 'لا يمكن إيقاف إلا حملة مجدولة أو قيد التشغيل مؤقتًا.'],
  'Only a paused campaign can be resumed.': ['Solo se puede reanudar una campaña en pausa.', 'Seule une campagne en pause peut être reprise.', 'Nur eine pausierte Kampagne kann fortgesetzt werden.', 'لا يمكن استئناف إلا حملة متوقفة مؤقتًا.'],
  'This campaign has already finished.': ['Esta campaña ya terminó.', 'Cette campagne est déjà terminée.', 'Diese Kampagne ist bereits beendet.', 'انتهت هذه الحملة بالفعل.'],
  'Batches can be paused, resumed or cancelled once the campaign is launched and until it finishes.': ['Los lotes se pueden pausar, reanudar o cancelar desde que se lanza la campaña hasta que termina.', 'Les lots peuvent être mis en pause, repris ou annulés après le lancement de la campagne et jusqu’à sa fin.', 'Stapel können nach dem Start der Kampagne und bis zu ihrem Ende pausiert, fortgesetzt oder abgebrochen werden.', 'يمكن إيقاف الدفعات مؤقتًا أو استئنافها أو إلغاؤها بعد إطلاق الحملة وحتى انتهائها.'],
  'Only a failed email, or one waiting for review, can be sent again.': ['Solo se puede volver a enviar un correo fallido o uno pendiente de revisión.', 'Seul un e-mail en échec, ou en attente de vérification, peut être renvoyé.', 'Nur eine fehlgeschlagene oder zu prüfende E-Mail kann erneut gesendet werden.', 'لا يمكن إعادة إرسال إلا رسالة فاشلة أو رسالة بانتظار المراجعة.'],
  'This campaign is not running.': ['Esta campaña no está en curso.', 'Cette campagne n’est pas en cours.', 'Diese Kampagne läuft nicht.', 'هذه الحملة لا تعمل.'],
  'Stop the campaign before deleting it.': ['Detén la campaña antes de eliminarla.', 'Arrêtez la campagne avant de la supprimer.', 'Stoppen Sie die Kampagne, bevor Sie sie löschen.', 'أوقف الحملة قبل حذفها.'],
  'This campaign has sent emails, so it is kept for its history.': ['Esta campaña ya envió correos, así que se conserva por su historial.', 'Cette campagne a envoyé des e-mails, elle est donc conservée pour son historique.', 'Diese Kampagne hat E-Mails gesendet und wird daher für den Verlauf aufbewahrt.', 'أرسلت هذه الحملة رسائل، لذا يُحتفظ بها لسجلّها.'],
  'Only people who manage marketing can change Campaign Settings.': ['Solo quienes gestionan marketing pueden cambiar la configuración de campañas.', 'Seules les personnes qui gèrent le marketing peuvent modifier les paramètres des campagnes.', 'Nur Personen, die das Marketing verwalten, können die Kampagneneinstellungen ändern.', 'لا يمكن تغيير إعدادات الحملات إلا لمن يدير التسويق.'],
  'Use HH:MM, like 09:00': ['Usa HH:MM, por ejemplo 09:00', 'Utilisez HH:MM, par exemple 09:00', 'Verwenden Sie HH:MM, z. B. 09:00', 'استخدم HH:MM، مثل 09:00'],
} satisfies TextTable;

/** Email campaign notifications, stored in English and translated when opened. */
export const emailCampaignNotifications = {
  'A campaign email to {name} failed': ['Falló un correo de campaña a {name}', 'Un e-mail de campagne à {name} a échoué', 'Eine Kampagnen-E-Mail an {name} ist fehlgeschlagen', 'فشلت رسالة حملة إلى {name}'],
  'Campaign paused: {name}': ['Campaña en pausa: {name}', 'Campagne en pause : {name}', 'Kampagne pausiert: {name}', 'الحملة متوقفة مؤقتًا: {name}'],
  'Batch {batch} of {name} is done': ['El lote {batch} de {name} terminó', 'Le lot {batch} de {name} est terminé', 'Stapel {batch} von {name} ist fertig', 'اكتملت الدفعة {batch} من {name}'],
  'Campaign finished: {name}': ['Campaña terminada: {name}', 'Campagne terminée : {name}', 'Kampagne beendet: {name}', 'انتهت الحملة: {name}'],
  '{sent} sent, {failed} failed.': ['{sent} enviados, {failed} fallidos.', '{sent} envoyés, {failed} en échec.', '{sent} gesendet, {failed} fehlgeschlagen.', 'أُرسل {sent}، وفشل {failed}.'],
  '{name} replied to {campaign}': ['{name} respondió a {campaign}', '{name} a répondu à {campaign}', '{name} hat auf {campaign} geantwortet', 'ردّ {name} على {campaign}'],
  'Campaign launched: {name}': ['Campaña lanzada: {name}', 'Campagne lancée : {name}', 'Kampagne gestartet: {name}', 'تم إطلاق الحملة: {name}'],
  '{count} emails in {batches} batches. The first goes {at}.': ['{count} correos en {batches} lotes. El primero sale {at}.', '{count} e-mails en {batches} lots. Le premier part {at}.', '{count} E-Mails in {batches} Stapeln. Die erste geht {at}.', '{count} رسالة في {batches} دفعات. تُرسل الأولى {at}.'],
} satisfies TextTable;
