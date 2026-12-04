import type { PhraseTable } from './types';

/** The duplicate rule (ADR 0118): companies and employees saved once in the organisation. */
export const duplicates = {
  'same name': ['mismo nombre', 'même nom', 'gleicher Name', 'الاسم نفسه'],
  'same website or email domain': ['mismo sitio web o dominio de correo', 'même site web ou domaine d’e-mail', 'gleiche Website oder E-Mail-Domain', 'الموقع أو نطاق البريد نفسه'],
  'same phone': ['mismo teléfono', 'même téléphone', 'gleiche Telefonnummer', 'الهاتف نفسه'],
  'same LinkedIn': ['mismo LinkedIn', 'même LinkedIn', 'gleiches LinkedIn', 'LinkedIn نفسه'],
  'This company is already in SampForce. It cannot be added again.': [
    'Esta empresa ya está en SampForce. No se puede añadir otra vez.',
    'Cette entreprise est déjà dans SampForce. Elle ne peut pas être ajoutée à nouveau.',
    'Dieses Unternehmen ist bereits in SampForce. Es kann nicht erneut hinzugefügt werden.',
    'هذه الشركة موجودة بالفعل في SampForce. لا يمكن إضافتها مرة أخرى.',
  ],
  'These details already belong to another employee. They cannot be saved again.': [
    'Estos datos ya pertenecen a otro empleado. No se pueden guardar otra vez.',
    'Ces coordonnées appartiennent déjà à un autre employé. Elles ne peuvent pas être enregistrées à nouveau.',
    'Diese Angaben gehören bereits zu einem anderen Mitarbeiter. Sie können nicht erneut gespeichert werden.',
    'هذه البيانات تخص موظفًا آخر بالفعل. لا يمكن حفظها مرة أخرى.',
  ],
  'Ask the owner or your manager if you need to work on it.': [
    'Pide acceso al propietario o a tu responsable si necesitas trabajar en ello.',
    'Demandez au responsable ou à votre manager si vous devez y travailler.',
    'Fragen Sie den Inhaber oder Ihre Führungskraft, wenn Sie daran arbeiten müssen.',
    'اطلب من المالك أو مديرك إذا كنت بحاجة إلى العمل عليه.',
  ],
  'Employees already in SampForce (same email, phone or LinkedIn, at any company) are skipped.': [
    'Se omiten los empleados que ya están en SampForce (mismo correo, teléfono o LinkedIn, en cualquier empresa).',
    'Les employés déjà dans SampForce (même e-mail, téléphone ou LinkedIn, dans n’importe quelle entreprise) sont ignorés.',
    'Mitarbeiter, die bereits in SampForce sind (gleiche E-Mail, Telefonnummer oder LinkedIn, bei jedem Unternehmen), werden übersprungen.',
    'يتم تخطي الموظفين الموجودين بالفعل في SampForce (البريد أو الهاتف أو LinkedIn نفسه، في أي شركة).',
  ],
  'Companies already in SampForce (same name, website, email domain, phone or LinkedIn) are skipped.': [
    'Se omiten las empresas que ya están en SampForce (mismo nombre, sitio web, dominio de correo, teléfono o LinkedIn).',
    'Les entreprises déjà dans SampForce (même nom, site web, domaine d’e-mail, téléphone ou LinkedIn) sont ignorées.',
    'Unternehmen, die bereits in SampForce sind (gleicher Name, Website, E-Mail-Domain, Telefonnummer oder LinkedIn), werden übersprungen.',
    'يتم تخطي الشركات الموجودة بالفعل في SampForce (الاسم أو الموقع أو نطاق البريد أو الهاتف أو LinkedIn نفسه).',
  ],
  'Companies already in SampForce (same name, website, email domain, phone or LinkedIn) get the new rows’ employees and fill their empty details. Employees already in SampForce are skipped.': [
    'Las empresas que ya están en SampForce (mismo nombre, sitio web, dominio de correo, teléfono o LinkedIn) reciben los empleados de las filas nuevas y completan sus datos vacíos. Se omiten los empleados que ya están en SampForce.',
    'Les entreprises déjà dans SampForce (même nom, site web, domaine d’e-mail, téléphone ou LinkedIn) reçoivent les employés des nouvelles lignes et complètent leurs champs vides. Les employés déjà dans SampForce sont ignorés.',
    'Unternehmen, die bereits in SampForce sind (gleicher Name, Website, E-Mail-Domain, Telefonnummer oder LinkedIn), erhalten die Mitarbeiter der neuen Zeilen und ergänzen ihre leeren Angaben. Mitarbeiter, die bereits in SampForce sind, werden übersprungen.',
    'الشركات الموجودة بالفعل في SampForce (الاسم أو الموقع أو نطاق البريد أو الهاتف أو LinkedIn نفسه) تحصل على موظفي الصفوف الجديدة وتُكمل بياناتها الفارغة. يتم تخطي الموظفين الموجودين بالفعل في SampForce.',
  ],
} as const satisfies PhraseTable;
