/**
 * Latvian interface text. Keep every user-visible string here so that an
 * English dictionary with the same shape can be added later.
 */
export const lv = {
  app: {
    // Product name: not translated.
    title: "Trusted Sender Names",
    tagline: "SMS sūtītāju vārdu reģistrs",
    version: "M3 · v0.1",
    academicNotice:
      "Akadēmisks prototips ar sintētiskiem datiem. Nav savienots ar reāliem mobilo sakaru operatoriem.",
  },
  nav: {
    label: "Galvenā navigācija",
    soon: "drīzumā",
    groups: {
      overview: "Pārskats",
      applicant: "Pieteicējs",
      reviewer: "Verificētājs",
      operators: "Operatori",
    },
    items: {
      dashboard: "Pārskats",
      myApplications: "Mani pieteikumi",
      newApplication: "Jauns pieteikums",
      queue: "Pieteikumu rinda",
      registration: "Reģistrācija ķēdē",
      smsCheck: "SMS pārbaude",
      snapshots: "Reģistra kopijas",
    },
  },
  actor: {
    label: "Darbojas kā",
    none: "Nav izvēlēts",
    hint: "Lomu izvēle drīzumā",
  },
  topbar: {
    chain: "Ķēde",
    consensus: "QBFT · 4 validatori",
    synthetic: "Sintētiski dati",
  },
  overview: {
    title: "Pārskats",
    subtitle: "Laboratorijas stāvoklis un sistēmas sadaļas",
    stats: {
      api: "API",
      latency: "Atbildes laiks",
      checkedAt: "Pēdējā pārbaude",
      chainId: "Ķēdes ID",
    },
    sections: {
      title: "Sadaļas",
      count: "3 lomas",
      columns: { section: "Sadaļa", actor: "Kas izmanto", actions: "Darbības", status: "Statuss" },
      rows: [
        {
          section: "Pieteicējs",
          actor: "Organizācija",
          actions: "Piesaka sūtītāja vārdu, seko statusam, iesniedz apelāciju",
        },
        {
          section: "Verificētājs",
          actor: "Neatkarīgs pārbaudītājs",
          actions: "Pārbauda uzņēmumu, pieņem lēmumu, reģistrē vārdu ķēdē",
        },
        {
          section: "Operatori un SMS",
          actor: "LMT, Tele2, Bite",
          actions: "Pārbauda SMS pēc sava lokālā reģistra kopijas",
        },
      ],
      planned: "Drīzumā",
    },
    participants: {
      title: "Tīkla dalībnieki",
      count: "simulēti",
      columns: { node: "Dalībnieks", consensus: "Konsenss", role: "Loma", registry: "Lokālā kopija" },
      validator: "Validators",
      yes: "Jā",
      no: "Nē",
      rows: [
        { node: "LMT", role: "Mobilo sakaru operators", registry: true },
        { node: "Tele2", role: "Mobilo sakaru operators", registry: true },
        { node: "Bite", role: "Mobilo sakaru operators", registry: true },
        { node: "Verificētājs", role: "Apstiprina un paraksta reģistrācijas", registry: false },
      ],
      footnote:
        "Validatori vienojas par blokiem. Tas nav uzņēmuma pārbaudes lēmums: to pieņem verificētājs.",
    },
  },
  status: {
    checking: "Pārbauda…",
    ready: "API ir pieejams",
    unavailable: "API vēl nav gatavs",
    unreachable: "API nav sasniedzams",
    readyShort: "Pieejams",
    unavailableShort: "Nav gatavs",
    unreachableShort: "Nav sasniedzams",
    unavailableDetail: "Serviss atbild, bet datubāze vēl nav pieejama.",
    unreachableDetail: "Pārliecinieties, ka laboratorijas konteineri darbojas.",
    retry: "Pārbaudīt",
  },
  footer: {
    group: "Latvijas Universitāte · Blokķēdes biznesā · 8. grupa",
  },
} as const;

export type Dictionary = typeof lv;
