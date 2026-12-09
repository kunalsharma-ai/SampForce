import type { TextTable } from '../catalogue';

/** Meetings (ADR 0146): the API's refusals and checks. */
export const meetingCenterText = {
  'A meeting can last at most 24 hours': ['Una reunión puede durar como máximo 24 horas', 'Une réunion peut durer au maximum 24 heures', 'Ein Meeting darf höchstens 24 Stunden dauern', 'يمكن أن يستمر الاجتماع 24 ساعة كحد أقصى'],
  'Ask for at most one year at a time': ['Pide como máximo un año cada vez', 'Demandez au maximum une année à la fois', 'Fragen Sie höchstens ein Jahr auf einmal ab', 'اطلب سنة واحدة كحد أقصى في كل مرة'],
  'Client login not found.': ['No se encontró el acceso del cliente.', 'Accès client introuvable.', 'Kundenzugang nicht gefunden.', 'لم يتم العثور على حساب دخول العميل.'],
  'Enter a full link starting with https://': ['Escribe un enlace completo que empiece por https://', 'Saisissez un lien complet commençant par https://', 'Geben Sie einen vollständigen Link ein, der mit https:// beginnt', 'أدخل رابطًا كاملًا يبدأ بـ https://'],
  'Give the participant a name': ['Ponle un nombre al participante', 'Donnez un nom au participant', 'Geben Sie dem Teilnehmer einen Namen', 'أدخل اسم المشارك'],
  'No meeting id': ['Falta el id de la reunión', 'Identifiant de réunion manquant', 'Keine Meeting-ID', 'لا يوجد معرّف للاجتماع'],
  'The new event is missing its id, title, start or end.': ['Al nuevo evento le falta el id, el título, el inicio o el final.', 'Il manque au nouvel événement son identifiant, son titre, son début ou sa fin.', 'Dem neuen Termin fehlen ID, Titel, Beginn oder Ende.', 'ينقص الحدث الجديد المعرّف أو العنوان أو البداية أو النهاية.'],
  'Only a meeting that is still to happen can be moved.': ['Solo se puede mover una reunión que aún no se ha celebrado.', 'Seule une réunion encore à venir peut être déplacée.', 'Nur ein Meeting, das noch bevorsteht, kann verschoben werden.', 'لا يمكن نقل إلا اجتماع لم يُعقد بعد.'],
  'Only the organiser, the team of the meeting or a manager can change it.': ['Solo el organizador, el equipo de la reunión o un responsable pueden cambiarla.', 'Seuls l’organisateur, l’équipe de la réunion ou un responsable peuvent la modifier.', 'Nur der Organisator, das Team des Meetings oder eine Führungskraft können es ändern.', 'لا يمكن تغييره إلا للمنظّم أو فريق الاجتماع أو مدير.'],
  'The meeting must end after it starts': ['La reunión debe terminar después de empezar', 'La réunion doit se terminer après son début', 'Das Meeting muss nach dem Beginn enden', 'يجب أن ينتهي الاجتماع بعد بدايته'],
  'This meeting is already closed.': ['Esta reunión ya está cerrada.', 'Cette réunion est déjà close.', 'Dieses Meeting ist bereits abgeschlossen.', 'هذا الاجتماع مغلق بالفعل.'],
} as const satisfies TextTable;
