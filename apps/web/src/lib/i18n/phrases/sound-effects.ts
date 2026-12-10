import type { PhraseTable } from './types';

/** Sound effects (ADR 0143): a sound for each kind of event, in Sound and alerts. */
export const soundEffects = {
  'A sound for each kind of event': ['Un sonido para cada tipo de evento', 'Un son pour chaque type d’événement', 'Ein Ton für jede Art von Ereignis', 'صوت لكل نوع من الأحداث'],
  'Each kind of event has its own sound, so you can tell what happened without looking. When several arrive together, you hear the most important one.': [
    'Cada tipo de evento tiene su propio sonido, para que sepas qué pasó sin mirar. Si llegan varios a la vez, oyes el más importante.',
    'Chaque type d’événement a son propre son : vous savez ce qui s’est passé sans regarder. Si plusieurs arrivent ensemble, vous entendez le plus important.',
    'Jede Art von Ereignis hat einen eigenen Ton, damit Sie ohne hinzusehen wissen, was passiert ist. Kommen mehrere gleichzeitig, hören Sie das wichtigste.',
    'لكل نوع من الأحداث صوته الخاص، فتعرف ما حدث دون أن تنظر. وإذا وصل عدة أحداث معًا تسمع أهمها.',
  ],
  'Play a sound when I finish something myself': ['Reproducir un sonido cuando termino algo yo mismo', 'Jouer un son quand je termine quelque chose moi-même', 'Einen Ton abspielen, wenn ich selbst etwas erledige', 'تشغيل صوت عندما أُنهي شيئًا بنفسي'],
  'For example:': ['Por ejemplo:', 'Par exemple :', 'Zum Beispiel:', 'على سبيل المثال:'],
  default: ['predeterminado', 'par défaut', 'Standard', 'افتراضي'],
  'Volume for {label}': ['Volumen de {label}', 'Volume pour {label}', 'Lautstärke für {label}', 'مستوى الصوت لـ {label}'],
  'Play the {label} sound': ['Reproducir el sonido de {label}', 'Jouer le son {label}', 'Ton für {label} abspielen', 'تشغيل صوت {label}'],
  'A short sound, once per notification, different for each kind of event: messages, bookings, completed work, wins, warnings and more. Never when you first open SampForce.': [
    'Un sonido corto, una vez por notificación, distinto para cada tipo de evento: mensajes, reservas, trabajo completado, logros, avisos y más. Nunca al abrir SampForce.',
    'Un son court, une fois par notification, différent pour chaque type d’événement : messages, réservations, travail terminé, réussites, alertes et plus. Jamais à l’ouverture de SampForce.',
    'Ein kurzer Ton pro Benachrichtigung, für jede Art von Ereignis anders: Nachrichten, Termine, erledigte Arbeit, Erfolge, Warnungen und mehr. Nie beim Öffnen von SampForce.',
    'صوت قصير، مرة لكل إشعار، مختلف لكل نوع من الأحداث: الرسائل والحجوزات والعمل المكتمل والنجاحات والتحذيرات وغيرها. لا يُشغَّل أبدًا عند فتح SampForce.',
  ],

  // The library's new sounds (the others are named in the phone's sound list).
  'Calendar knock': ['Toque de calendario', 'Toc du calendrier', 'Kalender-Klopfen', 'طرقة التقويم'],
  'Done tick': ['Tic de completado', 'Tic de fin', 'Erledigt-Tick', 'نقرة الإنجاز'],
  Launch: ['Lanzamiento', 'Lancement', 'Start', 'إطلاق'],
  Stamp: ['Sello', 'Tampon', 'Stempel', 'ختم'],

  // Kinds of event and their examples.
  'A client or teammate chats with you, an SMS, WhatsApp or portal message, a campaign reply': [
    'Un cliente o compañero te escribe por chat, un SMS, WhatsApp o mensaje del portal, una respuesta a una campaña',
    'Un client ou un collègue vous écrit dans le chat, un SMS, WhatsApp ou message du portail, une réponse à une campagne',
    'Ein Kunde oder Kollege chattet mit Ihnen, eine SMS-, WhatsApp- oder Portalnachricht, eine Antwort auf eine Kampagne',
    'عميل أو زميل يراسلك في الدردشة، رسالة SMS أو واتساب أو من البوابة، رد على حملة',
  ],
  'Calendar and meetings': ['Calendario y reuniones', 'Calendrier et réunions', 'Kalender und Besprechungen', 'التقويم والاجتماعات'],
  'A meeting is booked, moved or cancelled, someone blocks or frees your calendar': [
    'Se reserva, mueve o cancela una reunión, alguien bloquea o libera tu calendario',
    'Une réunion est réservée, déplacée ou annulée, quelqu’un bloque ou libère votre calendrier',
    'Eine Besprechung wird gebucht, verschoben oder abgesagt, jemand blockiert oder gibt Ihren Kalender frei',
    'حجز اجتماع أو نقله أو إلغاؤه، أو حجز أحدهم وقتًا في تقويمك أو تحريره',
  ],
  'New work for you': ['Trabajo nuevo para ti', 'Nouveau travail pour vous', 'Neue Arbeit für Sie', 'عمل جديد لك'],
  'A task, follow-up, company or RFQ is assigned to you': [
    'Se te asigna una tarea, seguimiento, empresa o RFQ',
    'Une tâche, un suivi, une entreprise ou un RFQ vous est attribué',
    'Ihnen wird eine Aufgabe, Nachverfolgung, ein Unternehmen oder eine RFQ zugewiesen',
    'إسناد مهمة أو متابعة أو شركة أو طلب عرض سعر إليك',
  ],
  'A task or follow-up is completed, a course is finished, you complete something yourself': [
    'Se completa una tarea o seguimiento, se termina un curso, completas algo tú mismo',
    'Une tâche ou un suivi est terminé, un cours est achevé, vous terminez quelque chose vous-même',
    'Eine Aufgabe oder Nachverfolgung ist erledigt, ein Kurs abgeschlossen, Sie erledigen selbst etwas',
    'اكتمال مهمة أو متابعة، إنهاء دورة، أو إنجازك شيئًا بنفسك',
  ],
  Wins: ['Logros', 'Réussites', 'Erfolge', 'النجاحات'],
  'A deal is won, a payment arrives, a badge, award or target is reached': [
    'Se gana un trato, llega un pago, se consigue una insignia, premio u objetivo',
    'Une affaire est gagnée, un paiement arrive, un badge, une récompense ou un objectif est atteint',
    'Ein Deal wird gewonnen, eine Zahlung geht ein, ein Abzeichen, eine Auszeichnung oder ein Ziel wird erreicht',
    'الفوز بصفقة، وصول دفعة، أو تحقيق شارة أو جائزة أو هدف',
  ],
  'Someone asks for your approval, or your request is approved': [
    'Alguien pide tu aprobación, o tu solicitud se aprueba',
    'Quelqu’un demande votre approbation, ou votre demande est approuvée',
    'Jemand bittet um Ihre Genehmigung, oder Ihre Anfrage wird genehmigt',
    'شخص يطلب موافقتك، أو تمت الموافقة على طلبك',
  ],
  'Rejections and losses': ['Rechazos y pérdidas', 'Refus et pertes', 'Ablehnungen und Verluste', 'الرفض والخسائر'],
  'A request is rejected, a deal is lost': ['Se rechaza una solicitud, se pierde un trato', 'Une demande est refusée, une affaire est perdue', 'Eine Anfrage wird abgelehnt, ein Deal geht verloren', 'رفض طلب أو خسارة صفقة'],
  'A follow-up or task is due soon, an RFQ deadline, a work status reminder': [
    'Un seguimiento o tarea vence pronto, el plazo de un RFQ, un recordatorio del estado de trabajo',
    'Un suivi ou une tâche arrive à échéance, la date limite d’un RFQ, un rappel d’état de travail',
    'Eine Nachverfolgung oder Aufgabe ist bald fällig, eine RFQ-Frist, eine Erinnerung an den Arbeitsstatus',
    'اقتراب موعد متابعة أو مهمة، موعد نهائي لطلب عرض سعر، تذكير بحالة العمل',
  ],
  Warnings: ['Avisos', 'Alertes', 'Warnungen', 'التحذيرات'],
  'Something is overdue, failed or escalated, an unusual sign-in': [
    'Algo está vencido, falló o se escaló, un inicio de sesión inusual',
    'Quelque chose est en retard, a échoué ou a été escaladé, une connexion inhabituelle',
    'Etwas ist überfällig, fehlgeschlagen oder eskaliert, eine ungewöhnliche Anmeldung',
    'شيء متأخر أو فشل أو تم تصعيده، تسجيل دخول غير معتاد',
  ],
  'An email campaign launches, a batch goes out, a campaign finishes': [
    'Se lanza una campaña de correo, sale un lote, termina una campaña',
    'Une campagne d’e-mails démarre, un lot part, une campagne se termine',
    'Eine E-Mail-Kampagne startet, ein Stapel geht raus, eine Kampagne endet',
    'إطلاق حملة بريد إلكتروني، إرسال دفعة، انتهاء حملة',
  ],
  'Work status': ['Estado de trabajo', 'État de travail', 'Arbeitsstatus', 'حالة العمل'],
  'A daily work status is submitted, reviewed or answered': [
    'Se envía, revisa o responde un estado de trabajo diario',
    'Un état de travail quotidien est envoyé, relu ou reçoit une réponse',
    'Ein täglicher Arbeitsstatus wird eingereicht, geprüft oder beantwortet',
    'إرسال حالة العمل اليومية أو مراجعتها أو الرد عليها',
  ],
  'Check-in and breaks': ['Entrada y descansos', 'Arrivée et pauses', 'Einchecken und Pausen', 'الحضور والاستراحات'],
  'A teammate checks in, takes a break or checks out': [
    'Un compañero registra su entrada, toma un descanso o registra su salida',
    'Un collègue pointe son arrivée, fait une pause ou pointe son départ',
    'Ein Kollege checkt ein, macht Pause oder checkt aus',
    'زميل يسجّل حضوره أو يأخذ استراحة أو يسجّل انصرافه',
  ],
  'An announcement is posted': ['Se publica un anuncio', 'Une annonce est publiée', 'Eine Ankündigung wird veröffentlicht', 'نشر إعلان'],
  'Any other notification': ['Cualquier otra notificación', 'Toute autre notification', 'Jede andere Benachrichtigung', 'أي إشعار آخر'],

  // The person's own finished actions.
  'You complete a task': ['Completas una tarea', 'Vous terminez une tâche', 'Sie erledigen eine Aufgabe', 'تُكمل مهمة'],
  'You complete an assigned task': ['Completas una tarea asignada', 'Vous terminez une tâche attribuée', 'Sie erledigen eine zugewiesene Aufgabe', 'تُكمل مهمة مُسندة إليك'],
  'You complete a follow-up': ['Completas un seguimiento', 'Vous terminez un suivi', 'Sie erledigen eine Nachverfolgung', 'تُكمل متابعة'],
  'You submit a course test': ['Envías una prueba de un curso', 'Vous envoyez un test de cours', 'Sie reichen einen Kurstest ein', 'تُرسل اختبار دورة'],
  'You mark a company as won': ['Marcas una empresa como ganada', 'Vous marquez une entreprise comme gagnée', 'Sie markieren ein Unternehmen als gewonnen', 'تضع علامة «تم الفوز» على شركة'],
  'You approve a request': ['Apruebas una solicitud', 'Vous approuvez une demande', 'Sie genehmigen eine Anfrage', 'توافق على طلب'],
  'You reject a request': ['Rechazas una solicitud', 'Vous refusez une demande', 'Sie lehnen eine Anfrage ab', 'ترفض طلبًا'],
  'You block time on your calendar': ['Bloqueas tiempo en tu calendario', 'Vous bloquez du temps dans votre calendrier', 'Sie blockieren Zeit in Ihrem Kalender', 'تحجز وقتًا في تقويمك'],
  'You submit your daily work status': ['Envías tu estado de trabajo diario', 'Vous envoyez votre état de travail quotidien', 'Sie reichen Ihren täglichen Arbeitsstatus ein', 'تُرسل حالة عملك اليومية'],
  'You review a work status': ['Revisas un estado de trabajo', 'Vous relisez un état de travail', 'Sie prüfen einen Arbeitsstatus', 'تراجع حالة عمل'],
  'You launch an email campaign': ['Lanzas una campaña de correo', 'Vous lancez une campagne d’e-mails', 'Sie starten eine E-Mail-Kampagne', 'تُطلق حملة بريد إلكتروني'],
  'You check in': ['Registras tu entrada', 'Vous pointez votre arrivée', 'Sie checken ein', 'تسجّل حضورك'],
  'You check out': ['Registras tu salida', 'Vous pointez votre départ', 'Sie checken aus', 'تسجّل انصرافك'],
  'You post an announcement': ['Publicas un anuncio', 'Vous publiez une annonce', 'Sie veröffentlichen eine Ankündigung', 'تنشر إعلانًا'],
} as const satisfies PhraseTable;
