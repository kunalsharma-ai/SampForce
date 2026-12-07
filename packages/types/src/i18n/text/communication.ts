import type { TextTable } from '../catalogue';

/** Communication Settings (ADR 0116): the API's messages about shared email accounts, connections and permissions. */
export const communicationText = {
  // Not found
  'Email account not found.': ['Cuenta de correo no encontrada.', 'Compte de messagerie introuvable.', 'E-Mail-Konto nicht gefunden.', 'حساب البريد غير موجود.'],
  'Connection not found.': ['Conexión no encontrada.', 'Connexion introuvable.', 'Verbindung nicht gefunden.', 'الاتصال غير موجود.'],
  'SMTP connection not found.': ['Conexión SMTP no encontrada.', 'Connexion SMTP introuvable.', 'SMTP-Verbindung nicht gefunden.', 'اتصال SMTP غير موجود.'],
  'Access not found.': ['Acceso no encontrado.', 'Accès introuvable.', 'Zugriff nicht gefunden.', 'الوصول غير موجود.'],

  // Accounts and connections
  'This account is private to one person. Make it shared first.': ['Esta cuenta es privada de una persona. Compártela primero.', 'Ce compte est privé à une seule personne. Rendez-le partagé d’abord.', 'Dieses Konto gehört nur einer Person. Machen Sie es zuerst gemeinsam nutzbar.', 'هذا الحساب خاص بشخص واحد. اجعله مشتركًا أولًا.'],
  'Signed in. It works.': ['Sesión iniciada. Funciona.', 'Connecté. Ça marche.', 'Angemeldet. Es funktioniert.', 'تم تسجيل الدخول. يعمل.'],
  'Enter a server name such as smtp.example.com': ['Escribe un nombre de servidor como smtp.example.com', 'Saisissez un nom de serveur comme smtp.example.com', 'Geben Sie einen Servernamen wie smtp.example.com ein', 'أدخل اسم خادم مثل smtp.example.com'],
  'Give the connection a name': ['Ponle un nombre a la conexión', 'Donnez un nom à la connexion', 'Geben Sie der Verbindung einen Namen', 'أعطِ الاتصال اسمًا'],
  'Give the account a name': ['Ponle un nombre a la cuenta', 'Donnez un nom au compte', 'Geben Sie dem Konto einen Namen', 'أعطِ الحساب اسمًا'],
} satisfies TextTable;
