import type { AppLanguage } from '@/i18n';

export interface LegalSection {
  heading: string;
  body: string;
}

export interface LegalDocument {
  title: string;
  intro: string;
  sections: readonly LegalSection[];
}

export interface LegalCopy {
  privacy: LegalDocument;
  terms: LegalDocument;
  legal: {
    title: string;
    information: string;
    community: string;
    privacyLabel: string;
    privacyDescription: string;
    deletionLabel: string;
    deletionDescription: string;
    termsLabel: string;
    termsDescription: string;
  };
  deletion: {
    title: string;
    permanent: string;
    description: string;
    confirmation: string;
    passwordLabel: string;
    passwordHint: string;
    deleteButton: string;
    confirmTitle: string;
    confirmBody: string;
    cancel: string;
    errorTitle: string;
    retry: string;
  };
}

export const legalCopy: Record<AppLanguage, LegalCopy> = {
  en: {
    legal: {
      title: 'Privacy & account deletion', information: 'Your information', community: 'Community',
      privacyLabel: 'Privacy policy',
      privacyDescription: 'Data we collect, why it is used, sharing, retention and your rights',
      deletionLabel: 'Account deletion',
      deletionDescription: 'Delete data in the app, or get help if you cannot sign in',
      termsLabel: 'Terms of use', termsDescription: 'Membership, community rules, reporting and moderation',
    },
    privacy: {
      title: 'Privacy policy',
      intro: 'Effective 18 September 2026. GeoFishing Associacion operates GeoFishing and the services that support it.',
      sections: [
        { heading: 'Information we process', body: 'We process account and membership information such as your name, email address, password hash, email-verification and membership status. We also process content you choose to add: trips, catches, notes, selected fishing locations, photos, videos, profile images, chat messages, comments, reactions and attachments. For security and operation, we process session and installation identifiers, push tokens when you opt in, and limited request information such as IP address.' },
        { heading: 'Location and device permissions', body: 'Location is optional. The app asks for foreground location only when you choose to save a fishing spot; you can deny it and enter a location manually. Camera, microphone and photo-library access are requested only when you choose to capture, select, record or save media.' },
        { heading: 'How we use information', body: 'We use information to create and secure membership, provide the shared journal and chat, deliver notifications you enable, operate the service and prevent fraud, abuse and security incidents. GeoFishing does not sell personal information, use behavioural advertising or include advertising or analytics SDKs.' },
        { heading: 'Sharing and service providers', body: 'Your profile and journal content are visible to active GeoFishing members as shown in the app. We use Cloudflare for hosting and storage and Expo for push notifications. Map, place-search and weather tools send the needed coordinates or search query directly from your device to OpenFreeMap/OpenStreetMap services, Photon or Nominatim, and Open-Meteo. Their own privacy terms apply.' },
        { heading: 'Retention and deletion', body: 'We keep account and app content while the account is open. Account deletion immediately removes your account, profile, trips, comments, reactions, messages, attachments, media, push registrations and sessions from the live service. Object cleanup retries automatically if a provider is temporarily unavailable. Operational backups age out within 30 days; information required by law or a documented security incident may be retained only for that purpose.' },
        { heading: 'Your choices and contact', body: 'You can edit your profile, control permissions in phone settings, mute chat alerts, sign out or delete the account. For privacy questions, a copy of your data, or help deleting an account you cannot access, contact GeoFishing Associacion through the support contact shown in About. Depending on your location, you may have rights to access, correct, delete, restrict, object to or receive your information.' },
      ],
    },
    terms: {
      title: 'Terms of use', intro: 'Effective 18 September 2026. By using GeoFishing, you agree to these terms.',
      sections: [
        { heading: 'Your account and content', body: 'Keep your password confidential and provide accurate account information. You are responsible for what you post and must have permission to share it. You retain ownership of your content and give GeoFishing the limited permission needed to host, show it to active members and operate the service.' },
        { heading: 'Community rules', body: 'Do not post unlawful, threatening, hateful, sexually explicit, deceptive, spammy, infringing or harmful content. Do not harass others, impersonate people, compromise accounts or misuse the service. Respect fishing rules, private property, people and wildlife.' },
        { heading: 'Reporting and moderation', body: 'You can report chat content and block members in the app. We may remove content or suspend or end an account that violates the rules or creates a safety or security risk.' },
        { heading: 'Availability and leaving', body: 'The service is provided as available and may change. You may stop using it and permanently delete your account at any time in Settings.' },
      ],
    },
    deletion: {
      title: 'Delete account', permanent: 'This is permanent',
      description: 'Deleting your account erases your profile, membership data, fishing journal, comments, reactions, chat messages, attachments, push registrations and stored media. It also signs you out on every device.',
      confirmation: 'Confirm with your password', passwordLabel: 'Current password',
      passwordHint: 'This protects your account if somebody has access to your unlocked phone.',
      deleteButton: 'Delete account permanently', confirmTitle: 'Delete your account permanently?',
      confirmBody: 'Your profile, fishing trips, chat messages, uploads and sessions will be removed. This cannot be undone.',
      cancel: 'Cancel', errorTitle: 'Could not delete account', retry: 'Please try again.',
    },
  },
  ka: {
    legal: {
      title: 'კონფიდენციალურობა და ანგარიშის წაშლა', information: 'თქვენი ინფორმაცია', community: 'საზოგადოება',
      privacyLabel: 'კონფიდენციალურობის პოლიტიკა',
      privacyDescription: 'რა მონაცემებს ვაგროვებთ, როგორ ვიყენებთ, გაზიარება, შენახვა და თქვენი უფლებები',
      deletionLabel: 'ანგარიშის წაშლა',
      deletionDescription: 'წაშალეთ მონაცემები აპში, ან მიიღეთ დახმარება თუ ანგარიშზე ვერ შედიხართ',
      termsLabel: 'გამოყენების პირობები', termsDescription: 'წევრობა, საზოგადოების წესები, შეტყობინება და მოდერაცია',
    },
    privacy: {
      title: 'კონფიდენციალურობის პოლიტიკა',
      intro: 'ძალაშია 2026 წლის 18 სექტემბრიდან. GeoFishing Associacion მართავს GeoFishing-სა და მის დამხმარე სერვისებს.',
      sections: [
        { heading: 'მონაცემები, რომლებსაც ვამუშავებთ', body: 'ვაგროვებთ ანგარიშისა და წევრობის მონაცემებს: სახელს, ელფოსტას, პაროლის ჰეშს, ელფოსტის დადასტურებასა და წევრობის სტატუსს. ასევე ვამუშავებთ თქვენ მიერ დამატებულ კონტენტს: თევზაობის ჩანაწერებს, ნადავლს, შენიშვნებს, არჩეულ ადგილმდებარეობას, ფოტოებს, ვიდეოებს, პროფილის სურათებს, ჩატის შეტყობინებებს, კომენტარებს, რეაქციებსა და დანართებს. უსაფრთხოებისა და მომსახურებისთვის ვამუშავებთ სესიისა და ინსტალაციის იდენტიფიკატორებს, თქვენს მიერ ჩართული შეტყობინებების ტოკენს და შეზღუდულ ტექნიკურ მონაცემებს, მაგალითად IP მისამართს.' },
        { heading: 'ლოკაცია და მოწყობილობის ნებართვები', body: 'ლოკაცია არჩევითია. აპი ითხოვს წინა პლანზე ლოკაციას მხოლოდ მაშინ, როდესაც გადაწყვეტთ სათევზაო ადგილის შენახვას; შეგიძლიათ უარი თქვათ და ადგილი ხელით მიუთითოთ. კამერის, მიკროფონისა და ფოტო ბიბლიოთეკის ნებართვას ვითხოვთ მხოლოდ მედიის გადაღების, არჩევის, ჩაწერის ან შენახვისას.' },
        { heading: 'როგორ ვიყენებთ მონაცემებს', body: 'მონაცემებს ვიყენებთ წევრობის შესაქმნელად და დასაცავად, საერთო ჟურნალისა და ჩატის მოსაწოდებლად, თქვენ მიერ ჩართული შეტყობინებების გასაგზავნად, სერვისის მუშაობისა და თაღლითობის, ბოროტად გამოყენებისა და უსაფრთხოების ინციდენტების აღსაკვეთად. GeoFishing არ ყიდის პერსონალურ მონაცემებს, არ იყენებს ქცევით რეკლამას, რეკლამის ან ანალიტიკის SDK-ებს.' },
        { heading: 'გაზიარება და მომსახურების მომწოდებლები', body: 'თქვენი პროფილი და ჟურნალის კონტენტი ჩანს აქტიური GeoFishing წევრებისთვის ისე, როგორც აპშია ნაჩვენები. ჰოსტინგისა და საცავისთვის ვიყენებთ Cloudflare-ს, ხოლო შეტყობინებებისთვის Expo-ს. რუკის, ადგილის ძებნისა და ამინდის ფუნქციების გამოყენებისას საჭირო კოორდინატები ან საძიებო ტექსტი პირდაპირ თქვენი მოწყობილობიდან იგზავნება OpenFreeMap/OpenStreetMap, Photon ან Nominatim და Open-Meteo სერვისებში. მათ საკუთარი კონფიდენციალურობის წესები აქვთ.' },
        { heading: 'შენახვა და წაშლა', body: 'ანგარიშისა და აპის კონტენტს ვინახავთ ანგარიშის არსებობის პერიოდში. ანგარიშის წაშლა დაუყოვნებლივ შლის ცოცხალი სერვისიდან ანგარიშს, პროფილს, ჩანაწერებს, კომენტარებს, რეაქციებს, შეტყობინებებს, დანართებს, მედიას, შეტყობინებების რეგისტრაციასა და სესიებს. თუ საცავის მომწოდებელი დროებით მიუწვდომელია, გასუფთავება ხელახლა ცდება. ოპერაციული ასლები იშლება არაუგვიანეს 30 დღისა; კანონით ან დოკუმენტირებული უსაფრთხოების ინციდენტისთვის საჭირო ინფორმაცია ინახება მხოლოდ ამ მიზნისთვის.' },
        { heading: 'თქვენი არჩევანი და კონტაქტი', body: 'შეგიძლიათ შეცვალოთ პროფილი, მართოთ ნებართვები ტელეფონის პარამეტრებიდან, გამორთოთ ჩატის შეტყობინებები, გახვიდეთ ანგარიშიდან ან წაშალოთ ის. კონფიდენციალურობის საკითხებზე, მონაცემების ასლის მისაღებად ან მიუწვდომელი ანგარიშის წასაშლელად დაუკავშირდით GeoFishing Associacion-ს About გვერდზე მითითებული დახმარების კონტაქტით. თქვენი მდებარეობიდან გამომდინარე, შესაძლოა გქონდეთ მონაცემებზე წვდომის, შესწორების, წაშლის, შეზღუდვის, წინააღმდეგობის ან ასლის მიღების უფლება.' },
      ],
    },
    terms: {
      title: 'გამოყენების პირობები', intro: 'ძალაშია 2026 წლის 18 სექტემბრიდან. GeoFishing-ის გამოყენებით ეთანხმებით ამ პირობებს.',
      sections: [
        { heading: 'თქვენი ანგარიში და კონტენტი', body: 'შეინახეთ პაროლი კონფიდენციალურად და მიუთითეთ ზუსტი მონაცემები. პასუხისმგებელი ხართ გამოქვეყნებულ კონტენტზე და უნდა გქონდეთ მისი გაზიარების უფლება. კონტენტის საკუთრება რჩება თქვენთან; GeoFishing იღებს მხოლოდ იმ შეზღუდულ უფლებას, რომელიც საჭიროა მისი ჰოსტინგისთვის, აქტიური წევრებისთვის საჩვენებლად და სერვისის მუშაობისთვის.' },
        { heading: 'საზოგადოების წესები', body: 'არ გამოაქვეყნოთ უკანონო, მუქარის შემცველი, სიძულვილის, სექსუალურად აშკარა, მოტყუებითი, სპამის, საავტორო უფლებების დამრღვევი ან საზიანო კონტენტი. არ შეავიწროვოთ სხვები, არ გაასაღოთ თავი სხვად, არ დააზიანოთ ანგარიშები და არ გამოიყენოთ სერვისი ბოროტად. პატივი ეცით თევზაობის წესებს, კერძო საკუთრებას, ადამიანებსა და ველურ ბუნებას.' },
        { heading: 'შეტყობინება და მოდერაცია', body: 'აპში შეგიძლიათ უჩივლოთ ჩატის კონტენტს და დაბლოკოთ წევრი. წესების დარღვევის ან უსაფრთხოების რისკის შემთხვევაში შეიძლება წავშალოთ კონტენტი, შევაჩეროთ ან გავაუქმოთ ანგარიში.' },
        { heading: 'ხელმისაწვდომობა და გასვლა', body: 'სერვისი მიეწოდება არსებული მდგომარეობით და შეიძლება შეიცვალოს. ნებისმიერ დროს შეგიძლიათ შეწყვიტოთ გამოყენება და პარამეტრებიდან სამუდამოდ წაშალოთ ანგარიში.' },
      ],
    },
    deletion: {
      title: 'ანგარიშის წაშლა', permanent: 'ეს მოქმედება შეუქცევადია',
      description: 'ანგარიშის წაშლა შლის თქვენს პროფილს, წევრობის მონაცემებს, სათევზაო ჟურნალს, კომენტარებს, რეაქციებს, ჩატის შეტყობინებებს, დანართებს, შეტყობინებების რეგისტრაციასა და შენახულ მედიას. ასევე გახვალთ ანგარიშიდან ყველა მოწყობილობაზე.',
      confirmation: 'დაადასტურეთ პაროლით', passwordLabel: 'მიმდინარე პაროლი',
      passwordHint: 'ეს იცავს თქვენს ანგარიშს, თუ ვინმეს აქვს წვდომა თქვენს გახსნილ ტელეფონზე.',
      deleteButton: 'ანგარიშის სამუდამოდ წაშლა', confirmTitle: 'სამუდამოდ წავშალოთ ანგარიში?',
      confirmBody: 'წაიშლება პროფილი, თევზაობის ჩანაწერები, ჩატის შეტყობინებები, ატვირთული მასალა და სესიები. ეს მოქმედება ვერ გაუქმდება.',
      cancel: 'გაუქმება', errorTitle: 'ანგარიშის წაშლა ვერ მოხერხდა', retry: 'სცადეთ ხელახლა.',
    },
  },
  ru: {
    legal: {
      title: 'Конфиденциальность и удаление аккаунта', information: 'Ваши данные', community: 'Сообщество',
      privacyLabel: 'Политика конфиденциальности',
      privacyDescription: 'Какие данные мы собираем, зачем, передача, хранение и ваши права',
      deletionLabel: 'Удаление аккаунта',
      deletionDescription: 'Удалите данные в приложении или получите помощь, если не можете войти',
      termsLabel: 'Условия использования', termsDescription: 'Членство, правила сообщества, жалобы и модерация',
    },
    privacy: {
      title: 'Политика конфиденциальности',
      intro: 'Действует с 18 сентября 2026 года. GeoFishing Associacion управляет GeoFishing и поддерживающими его сервисами.',
      sections: [
        { heading: 'Какие данные мы обрабатываем', body: 'Мы обрабатываем данные аккаунта и членства: имя, адрес электронной почты, хеш пароля, подтверждение почты и статус членства. Также мы обрабатываем добавленный вами контент: рыбалки, уловы, заметки, выбранные места рыбалки, фото, видео, изображения профиля, сообщения чата, комментарии, реакции и вложения. Для безопасности и работы сервиса мы обрабатываем идентификаторы сессии и установки, токен push-уведомлений при вашем согласии и ограниченные технические сведения, например IP-адрес.' },
        { heading: 'Геолокация и разрешения устройства', body: 'Геолокация необязательна. Приложение запрашивает доступ к геолокации на переднем плане только когда вы решаете сохранить место рыбалки; можно отказать и указать место вручную. Доступ к камере, микрофону и медиатеке запрашивается только когда вы выбираете снять, выбрать, записать или сохранить медиа.' },
        { heading: 'Как мы используем данные', body: 'Мы используем данные для создания и защиты членства, работы общего журнала и чата, отправки включённых вами уведомлений, работы сервиса и предотвращения мошенничества, злоупотреблений и инцидентов безопасности. GeoFishing не продаёт персональные данные, не использует поведенческую рекламу и не включает SDK рекламы или аналитики.' },
        { heading: 'Передача и поставщики услуг', body: 'Ваш профиль и записи журнала видны активным участникам GeoFishing так, как показано в приложении. Для хостинга и хранения мы используем Cloudflare, а для push-уведомлений — Expo. При использовании карты, поиска места или погоды необходимые координаты или запрос отправляются с вашего устройства напрямую сервисам OpenFreeMap/OpenStreetMap, Photon или Nominatim и Open-Meteo. К ним применяются их собственные правила конфиденциальности.' },
        { heading: 'Хранение и удаление', body: 'Мы храним данные аккаунта и приложения, пока аккаунт открыт. Удаление аккаунта сразу удаляет из работающего сервиса аккаунт, профиль, записи, комментарии, реакции, сообщения, вложения, медиа, регистрацию уведомлений и сессии. Если поставщик хранилища временно недоступен, очистка повторяется автоматически. Операционные резервные копии удаляются не позднее чем через 30 дней; сведения, которые требуются законом или для документированного инцидента безопасности, хранятся только для этой цели.' },
        { heading: 'Ваш выбор и контакт', body: 'Вы можете изменить профиль, управлять разрешениями в настройках телефона, отключить уведомления чата, выйти или удалить аккаунт. По вопросам конфиденциальности, для получения копии данных или удаления недоступного аккаунта обратитесь в GeoFishing Associacion по контакту поддержки на странице About. В зависимости от вашего местонахождения у вас могут быть права на доступ, исправление, удаление, ограничение, возражение или получение копии ваших данных.' },
      ],
    },
    terms: {
      title: 'Условия использования', intro: 'Действуют с 18 сентября 2026 года. Используя GeoFishing, вы принимаете эти условия.',
      sections: [
        { heading: 'Ваш аккаунт и контент', body: 'Храните пароль в тайне и указывайте точные данные аккаунта. Вы отвечаете за публикуемый контент и должны иметь право им делиться. Права на контент остаются у вас; GeoFishing получает только ограниченное разрешение, необходимое для хранения, показа активным участникам и работы сервиса.' },
        { heading: 'Правила сообщества', body: 'Не публикуйте незаконный, угрожающий, разжигающий ненависть, откровенно сексуальный, обманный, спамный, нарушающий права или вредный контент. Не преследуйте других, не выдавайте себя за других лиц, не взламывайте аккаунты и не злоупотребляйте сервисом. Соблюдайте правила рыбалки, уважайте частную собственность, людей и дикую природу.' },
        { heading: 'Жалобы и модерация', body: 'В приложении можно пожаловаться на контент чата и заблокировать участника. Мы можем удалить контент, приостановить или закрыть аккаунт, нарушающий правила или создающий риск безопасности.' },
        { heading: 'Доступность и уход', body: 'Сервис предоставляется по мере доступности и может меняться. Вы можете прекратить использование и навсегда удалить аккаунт в настройках в любое время.' },
      ],
    },
    deletion: {
      title: 'Удаление аккаунта', permanent: 'Это действие необратимо',
      description: 'Удаление аккаунта стирает профиль, данные членства, журнал рыбалок, комментарии, реакции, сообщения чата, вложения, регистрацию уведомлений и сохранённые медиа. Вы также выйдете из аккаунта на всех устройствах.',
      confirmation: 'Подтвердите паролем', passwordLabel: 'Текущий пароль',
      passwordHint: 'Это защищает аккаунт, если кто-то получил доступ к разблокированному телефону.',
      deleteButton: 'Удалить аккаунт навсегда', confirmTitle: 'Удалить аккаунт навсегда?',
      confirmBody: 'Профиль, записи о рыбалке, сообщения чата, загрузки и сессии будут удалены. Отменить это нельзя.',
      cancel: 'Отмена', errorTitle: 'Не удалось удалить аккаунт', retry: 'Пожалуйста, попробуйте ещё раз.',
    },
  },
};
