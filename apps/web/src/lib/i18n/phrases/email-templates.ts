import type { PhraseTable } from './types';

/** Email template library (ADR 0113): activities, the library page, the editor and the template shelf in compose windows. */
export const emailTemplates = {
  // Menu entry
  'Email Templates': ['Plantillas de correo', 'Modèles d’e-mail', 'E-Mail-Vorlagen', 'قوالب البريد الإلكتروني'],
  'Ready-made emails grouped by activity (Bids, Project management, Follow-ups and your own), filled in for the recipient when you write.': [
    'Correos listos agrupados por actividad (Ofertas, Gestión de proyectos, Seguimientos y las tuyas), rellenados para el destinatario al escribir.',
    'Des e-mails prêts à l’emploi regroupés par activité (Offres, Gestion de projet, Relances et les vôtres), remplis pour le destinataire quand vous écrivez.',
    'Fertige E-Mails nach Tätigkeit gruppiert (Angebote, Projektmanagement, Nachfassen und Ihre eigenen), beim Schreiben für den Empfänger ausgefüllt.',
    'رسائل جاهزة مجمّعة حسب النشاط (العروض وإدارة المشاريع والمتابعات وأنشطتك)، تُملأ للمستلم عند الكتابة.',
  ],
  'Activities with their own colour and icon': ['Actividades con su propio color e icono', 'Des activités avec leur couleur et leur icône', 'Tätigkeiten mit eigener Farbe und eigenem Symbol', 'أنشطة بلونها وأيقونتها'],
  'Ready-made Bids and Project management templates': ['Plantillas listas de Ofertas y Gestión de proyectos', 'Modèles prêts à l’emploi Offres et Gestion de projet', 'Fertige Vorlagen für Angebote und Projektmanagement', 'قوالب جاهزة للعروض وإدارة المشاريع'],
  'Recipient name filled in from the CRM or the To address': ['Nombre del destinatario rellenado desde el CRM o la dirección Para', 'Nom du destinataire rempli depuis le CRM ou l’adresse À', 'Empfängername aus dem CRM oder der An-Adresse ausgefüllt', 'اسم المستلم يُملأ من CRM أو من عنوان إلى'],
  'Pick a template in Mail and on any contact': ['Elige una plantilla en Correo y en cualquier contacto', 'Choisissez un modèle dans la messagerie et sur tout contact', 'Vorlage in Mail und bei jedem Kontakt wählen', 'اختر قالبًا في البريد وفي أي جهة اتصال'],

  // Library page
  'Email templates': ['Plantillas de correo', 'Modèles d’e-mail', 'E-Mail-Vorlagen', 'قوالب البريد الإلكتروني'],
  'Ready-made emails for every activity': ['Correos listos para cada actividad', 'Des e-mails prêts pour chaque activité', 'Fertige E-Mails für jede Tätigkeit', 'رسائل جاهزة لكل نشاط'],
  'Pick a template while writing in Mail or on any contact, and the recipient’s name fills itself in. Group templates by activity and add your own.': [
    'Elige una plantilla mientras escribes en Correo o en cualquier contacto, y el nombre del destinatario se rellena solo. Agrupa las plantillas por actividad y añade las tuyas.',
    'Choisissez un modèle en écrivant dans la messagerie ou sur un contact, et le nom du destinataire se remplit tout seul. Regroupez les modèles par activité et ajoutez les vôtres.',
    'Wählen Sie beim Schreiben in Mail oder bei einem Kontakt eine Vorlage, und der Name des Empfängers wird automatisch eingesetzt. Gruppieren Sie Vorlagen nach Tätigkeit und fügen Sie eigene hinzu.',
    'اختر قالبًا أثناء الكتابة في البريد أو في أي جهة اتصال، وسيُملأ اسم المستلم تلقائيًا. جمّع القوالب حسب النشاط وأضف قوالبك.',
  ],
  'New activity': ['Nueva actividad', 'Nouvelle activité', 'Neue Tätigkeit', 'نشاط جديد'],
  'Times used': ['Veces usadas', 'Utilisations', 'Mal verwendet', 'مرات الاستخدام'],
  'All templates': ['Todas las plantillas', 'Tous les modèles', 'Alle Vorlagen', 'كل القوالب'],
  'Every template you can use, grouped by activity.': ['Todas las plantillas que puedes usar, agrupadas por actividad.', 'Tous les modèles que vous pouvez utiliser, regroupés par activité.', 'Alle Vorlagen, die Sie nutzen können, nach Tätigkeit gruppiert.', 'كل القوالب التي يمكنك استخدامها، مجمّعة حسب النشاط.'],
  'Templates not in an activity.': ['Plantillas sin actividad.', 'Modèles sans activité.', 'Vorlagen ohne Tätigkeit.', 'قوالب ليست ضمن نشاط.'],
  'Add an activity': ['Añadir una actividad', 'Ajouter une activité', 'Tätigkeit hinzufügen', 'إضافة نشاط'],
  'Search templates': ['Buscar plantillas', 'Rechercher des modèles', 'Vorlagen suchen', 'ابحث في القوالب'],
  'Most used': ['Más usadas', 'Les plus utilisés', 'Am häufigsten verwendet', 'الأكثر استخدامًا'],
  'Recently changed': ['Cambiadas recientemente', 'Modifiés récemment', 'Zuletzt geändert', 'المعدّلة مؤخرًا'],
  'No templates match your search.': ['Ninguna plantilla coincide con tu búsqueda.', 'Aucun modèle ne correspond à votre recherche.', 'Keine Vorlage passt zu Ihrer Suche.', 'لا توجد قوالب تطابق بحثك.'],
  'No templates in this activity yet.': ['Aún no hay plantillas en esta actividad.', 'Pas encore de modèle dans cette activité.', 'Noch keine Vorlagen in dieser Tätigkeit.', 'لا توجد قوالب في هذا النشاط بعد.'],
  'Ready-made': ['Lista para usar', 'Prêt à l’emploi', 'Fertig', 'جاهز'],
  'More actions for {name}': ['Más acciones para {name}', 'Autres actions pour {name}', 'Weitere Aktionen für {name}', 'إجراءات أخرى لـ {name}'],
  'Restore original text': ['Restaurar el texto original', 'Rétablir le texte d’origine', 'Originaltext wiederherstellen', 'استعادة النص الأصلي'],
  'Write an email with {name}': ['Escribir un correo con {name}', 'Écrire un e-mail avec {name}', 'E-Mail mit {name} schreiben', 'اكتب رسالة باستخدام {name}'],
  'Preview {name}': ['Vista previa de {name}', 'Aperçu de {name}', 'Vorschau von {name}', 'معاينة {name}'],
  'How it reads for a sample recipient, {name}.': ['Cómo se lee para un destinatario de ejemplo, {name}.', 'Ce que lit un destinataire d’exemple, {name}.', 'So liest es ein Beispielempfänger, {name}.', 'كيف يقرؤها مستلم تجريبي، {name}.'],

  // Template editor
  'Use the field buttons to add the recipient’s name and other details. They are filled in when you pick the template while writing.': [
    'Usa los botones de campo para añadir el nombre del destinatario y otros datos. Se rellenan al elegir la plantilla mientras escribes.',
    'Utilisez les boutons de champ pour ajouter le nom du destinataire et d’autres informations. Ils sont remplis quand vous choisissez le modèle en écrivant.',
    'Mit den Feldschaltflächen fügen Sie den Namen des Empfängers und weitere Angaben ein. Sie werden ausgefüllt, wenn Sie die Vorlage beim Schreiben wählen.',
    'استخدم أزرار الحقول لإضافة اسم المستلم وتفاصيل أخرى. تُملأ عند اختيار القالب أثناء الكتابة.',
  ],
  'Template name': ['Nombre de la plantilla', 'Nom du modèle', 'Name der Vorlage', 'اسم القالب'],
  'For example: Loop in Bids Team': ['Por ejemplo: Incluir al equipo de Ofertas', 'Par exemple : Mettre l’équipe Offres en copie', 'Zum Beispiel: Angebotsteam einbeziehen', 'مثال: إشراك فريق العروض'],
  'Insert field': ['Insertar campo', 'Insérer un champ', 'Feld einfügen', 'إدراج حقل'],
  'This template is designed with blocks. Change its content in Email Sequences, under Templates.': [
    'Esta plantilla está diseñada con bloques. Cambia su contenido en Secuencias de correo, en Plantillas.',
    'Ce modèle est conçu avec des blocs. Modifiez son contenu dans Séquences d’e-mails, sous Modèles.',
    'Diese Vorlage ist mit Blöcken gestaltet. Ändern Sie den Inhalt unter E-Mail-Sequenzen, Vorlagen.',
    'هذا القالب مصمم بالكتل. غيّر محتواه في سلاسل البريد، ضمن القوالب.',
  ],
  'Open Email Sequences': ['Abrir Secuencias de correo', 'Ouvrir Séquences d’e-mails', 'E-Mail-Sequenzen öffnen', 'فتح سلاسل البريد'],
  'Share with the workspace': ['Compartir con el espacio de trabajo', 'Partager avec l’espace de travail', 'Mit dem Workspace teilen', 'مشاركة مع مساحة العمل'],
  'Everyone in the workspace can use it. Only you and marketing managers can change it.': [
    'Todos en el espacio de trabajo pueden usarla. Solo tú y los responsables de marketing pueden cambiarla.',
    'Tout l’espace de travail peut l’utiliser. Seuls vous et les responsables marketing pouvez le modifier.',
    'Alle im Workspace können sie nutzen. Nur Sie und Marketing-Verantwortliche können sie ändern.',
    'يمكن للجميع في مساحة العمل استخدامه. أنت ومديرو التسويق فقط يمكنكم تغييره.',
  ],
  'Your templates are only visible to you.': ['Tus plantillas solo las ves tú.', 'Vos modèles ne sont visibles que par vous.', 'Ihre Vorlagen sehen nur Sie.', 'قوالبك مرئية لك فقط.'],
  'Create template': ['Crear plantilla', 'Créer le modèle', 'Vorlage erstellen', 'إنشاء القالب'],

  // Activity dialog
  'An activity groups templates for one kind of work, such as Bids or Project management.': [
    'Una actividad agrupa plantillas para un tipo de trabajo, como Ofertas o Gestión de proyectos.',
    'Une activité regroupe les modèles d’un type de travail, comme Offres ou Gestion de projet.',
    'Eine Tätigkeit gruppiert Vorlagen für eine Art von Arbeit, etwa Angebote oder Projektmanagement.',
    'يجمع النشاط قوالب نوع واحد من العمل، مثل العروض أو إدارة المشاريع.',
  ],
  'Activity name': ['Nombre de la actividad', 'Nom de l’activité', 'Name der Tätigkeit', 'اسم النشاط'],
  'A short description': ['Una descripción breve', 'Une courte description', 'Eine kurze Beschreibung', 'وصف قصير'],
  'For example: Invoicing': ['Por ejemplo: Facturación', 'Par exemple : Facturation', 'Zum Beispiel: Rechnungen', 'مثال: الفوترة'],
  Amber: ['Ámbar', 'Ambre', 'Bernstein', 'كهرماني'],
  Blue: ['Azul', 'Bleu', 'Blau', 'أزرق'],
  Violet: ['Violeta', 'Violet', 'Violett', 'بنفسجي'],
  Rose: ['Rosa', 'Rose', 'Rosa', 'وردي'],
  Cyan: ['Cian', 'Cyan', 'Cyan', 'سماوي'],
  Orange: ['Naranja', 'Orange', 'Orange', 'برتقالي'],
  Slate: ['Pizarra', 'Ardoise', 'Schiefer', 'رمادي'],
  'Delete activity': ['Eliminar actividad', 'Supprimer l’activité', 'Tätigkeit löschen', 'حذف النشاط'],
  'Add activity': ['Añadir actividad', 'Ajouter l’activité', 'Tätigkeit hinzufügen', 'إضافة النشاط'],
  'Deleting an activity keeps its templates. They move to Other.': [
    'Al eliminar una actividad se conservan sus plantillas. Pasan a Otras.',
    'Supprimer une activité conserve ses modèles. Ils passent dans Autres.',
    'Beim Löschen einer Tätigkeit bleiben ihre Vorlagen erhalten. Sie wandern zu Sonstige.',
    'حذف النشاط يُبقي قوالبه. تنتقل إلى أخرى.',
  ],

  // Template shelf in compose windows
  'Manage templates': ['Gestionar plantillas', 'Gérer les modèles', 'Vorlagen verwalten', 'إدارة القوالب'],
  'Close templates': ['Cerrar plantillas', 'Fermer les modèles', 'Vorlagen schließen', 'إغلاق القوالب'],
  '{template} filled in for {name}.': ['{template} rellenada para {name}.', '{template} rempli pour {name}.', '{template} für {name} ausgefüllt.', 'تم ملء {template} لـ {name}.'],
  '{template} added. Add the recipient to fill in their name.': [
    '{template} añadida. Añade el destinatario para rellenar su nombre.',
    '{template} ajouté. Ajoutez le destinataire pour remplir son nom.',
    '{template} eingefügt. Fügen Sie den Empfänger hinzu, um seinen Namen einzusetzen.',
    'تمت إضافة {template}. أضف المستلم لملء اسمه.',
  ],
} as const satisfies PhraseTable;
