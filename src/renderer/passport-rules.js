// Passport photo rules per country, from official government pages (checked December 2026).
// Rules change, so the app always links to the source and asks people to double-check.
//
// w, h       printed size in mm (the crop frame uses this aspect ratio)
// head       allowed chin-to-crown height in mm on the printed photo, used for the guides
// crown      gap above the head in mm, used to place the guides
// digital    online upload file Docsafe creates: exact pixels and file-size limits (bytes)
// onlineNote shown when the online process differs (e.g. no cropping wanted)
// bg         plain background colour used when Docsafe replaces the background

const KB = 1024;
const MB = 1024 * 1024;
const WHITE = '#ffffff';
const LIGHT_GREY = '#e6e6e6'; // for countries asking for a light, not necessarily white, background

export const COUNTRIES = {
  sg: {
    label: 'Singapore passport / IC (ICA)',
    w: 35, h: 45, head: [32, 36], crown: 3, bg: WHITE,
    digital: { w: 400, h: 514, maxBytes: 8 * MB, formats: 'JPG, JPEG, HEIC, HEIF or PNG' },
    rules: [
      'Online (ICA e-Services): exactly 400 × 514 pixels, JPG/JPEG/HEIC/HEIF/PNG, up to 8 MB.',
      'Printed: 35 × 45 mm, in colour.',
      'Plain, evenly lit white background with no patterns, objects or shadows.',
      'Face the camera, head straight, eyes open, mouth closed, neutral expression.',
      'Clear glasses are fine if your eyes are visible and there is no glare. Religious head coverings are fine if your face is fully visible.',
      'Cropping and resizing are fine. No filters, retouching or changes to your face.',
    ],
    tips: [
      'ICA recommends asking someone else to take the photo, because selfies usually don\'t meet the requirements.',
      'Print on matte or semi-matte paper if you need a physical copy.',
    ],
    source: { name: 'ICA photo guidelines', url: 'https://ica.gov.sg/photo-guidelines' },
  },
  my: {
    label: 'Malaysia passport (Imigresen)',
    w: 35, h: 50, head: [32, 37], crown: 5, bg: WHITE,
    digital: { w: 700, h: 1000, minBytes: 100 * KB, maxBytes: 1 * MB, formats: 'JPG' },
    rules: [
      'Printed: 35 × 50 mm.',
      'White background. The online system rejects photos whose background isn\'t white.',
      'Wear dark clothing that covers your shoulders and chest. Head coverings must be dark (preferably black) with the face fully visible.',
      'No glasses, coloured contact lenses, or head and hair accessories.',
      'MyOnline Passport uploads: JPG between 100 KB and 1 MB (based on the portal\'s own error messages, since Imigresen doesn\'t publish pixel sizes).',
    ],
    tips: ['Check the requirements shown on the Imigresen portal when you upload, as they are not published in full elsewhere.'],
    source: { name: 'Jabatan Imigresen Malaysia', url: 'https://www.imi.gov.my/' },
  },
  uk: {
    label: 'United Kingdom passport (HM Passport Office)',
    w: 35, h: 45, head: [29, 34], crown: 4, bg: LIGHT_GREY,
    digital: null,
    onlineNote: 'For online applications, GOV.UK asks for an uncropped photo at least 600 × 750 pixels and 50 KB to 10 MB, and crops it for you. Upload your original photo instead of a cropped one. Use this tool for printed photos.',
    rules: [
      'Printed: 35 × 45 mm. Head 29 to 34 mm from chin to crown.',
      'Online: at least 600 × 750 pixels, 50 KB to 10 MB, unaltered and uncropped.',
      'Plain, light-coloured background with clear contrast.',
      'Plain expression, mouth closed, facing forwards, eyes open and visible.',
      'Glasses only if you must wear them, with no glare, tint or frames over your eyes. No head coverings unless for religious or medical reasons.',
      'Taken in the last month.',
    ],
    tips: ['Have someone else take the photo. Photo booth or shop photos come with a code and are more likely to be accepted.'],
    source: { name: 'GOV.UK: Photos for passports', url: 'https://www.gov.uk/photos-for-passports/digital-photo-rules' },
  },
  us: {
    label: 'United States passport / visa (2 × 2 in)',
    w: 50.8, h: 50.8, head: [25.4, 35], crown: 6, bg: WHITE,
    digital: { w: 1200, h: 1200, maxBytes: 240 * KB, formats: 'JPEG' },
    rules: [
      'Printed: 2 × 2 inches (51 × 51 mm). Head 1 to 1⅜ inches (25 to 35 mm) from chin to top of head.',
      'Digital (visa applications): square, 600 × 600 to 1200 × 1200 pixels, JPEG, colour, 240 KB or smaller.',
      'White or off-white background, plain, no shadows.',
      'Neutral expression or a natural smile, eyes open, mouth closed.',
      'No glasses of any kind (a signed doctor\'s note is needed if you can\'t remove them).',
      'Taken in the last 6 months.',
    ],
    tips: ['For online passport renewal, follow the upload instructions on travel.state.gov, which may differ from the visa spec.'],
    source: { name: 'travel.state.gov passport photos', url: 'https://travel.state.gov/en/passports/apply/help/photos.html' },
  },
  in: {
    label: 'India passport (35 × 45 mm, ICAO)',
    w: 35, h: 45, head: [36, 38], crown: 2, bg: WHITE,
    digital: { w: 630, h: 810, formats: 'JPEG' },
    rules: [
      'Digital: 630 × 810 pixels. Printed: 35 × 45 mm.',
      'Face takes up 80 to 85% of the photo, from top of hair to bottom of chin.',
      'White background with no shadows.',
      'Natural expression, mouth closed. Take glasses off to avoid reflections.',
      'Colour, unaltered by software. No head coverings except for religious reasons.',
    ],
    tips: ['Indian missions have recently moved to these ICAO rules, and some still list older sizes. Check your local Passport Seva or embassy page.'],
    source: { name: 'High Commission of India notice on new ICAO photo rules', url: 'https://www.hcigaborone.gov.in/docs/1764218847Notice%20_%20New%20ICAO-Guidelines.pdf' },
  },
  au: {
    label: 'Australia passport',
    w: 35, h: 45, head: [32, 36], crown: 4, bg: WHITE,
    digital: null,
    onlineNote: 'The Australian Passport Office asks for printed photos and advises against online photo services and apps. Docsafe works offline, but submit printed photos as instructed.',
    rules: [
      'Printed: 35 to 40 mm wide, 45 to 50 mm high. Face 32 to 36 mm from chin to crown.',
      'Plain white or light grey background that contrasts with your face.',
      'Neutral expression, eyes open, facing the camera straight on.',
      'No glasses unless you can\'t remove them for medical reasons.',
      'Less than 6 months old.',
    ],
    tips: ['Print as colour dye-sublimation on heavy glossy paper (at least 200 gsm), not on an inkjet printer.'],
    source: { name: 'Australian Passport Office', url: 'https://www.passports.gov.au/passport-photos' },
  },
  ca: {
    label: 'Canada passport (printed 50 × 70 mm)',
    w: 50, h: 70, head: [31, 36], crown: 12, bg: WHITE,
    digital: null,
    onlineNote: 'Online renewals need a digital photo taken by a commercial photographer, saved straight from the camera: 3:2 portrait, at least 1200 × 1800 pixels, 200 KB to 5 MB. Docsafe can\'t produce that, so use it for printed photos only.',
    rules: [
      'Printed: 50 mm wide × 70 mm high. Face 31 to 36 mm from chin to crown.',
      'Plain white or light-coloured background.',
      'Neutral expression, eyes open, mouth closed.',
      'Glasses allowed if your eyes are clearly visible with no glare. No tinted lenses.',
      'Taken no more than 6 months before you apply.',
    ],
    tips: [],
    source: { name: 'Government of Canada passport photos', url: 'https://www.canada.ca/en/immigration-refugees-citizenship/services/canadian-passports/photos.html' },
  },
  hk: {
    label: 'Hong Kong SAR passport (ImmD)',
    w: 40, h: 50, head: [32, 36], crown: 4, bg: WHITE,
    digital: { w: 1280, h: 1600, maxBytes: 5 * MB, formats: 'JPEG' },
    rules: [
      'Printed: 40 × 50 mm. Head 32 to 36 mm from chin to crown, with enough headroom.',
      'Online and app applications: JPEG up to 5 MB, at least 1200 × 1600 pixels from a camera.',
      'Plain white background. Full frontal face, centred.',
      'No hair or frames across the eyes, no flash reflections or shadows.',
      'Avoid headwear, heavy make-up, and very dark or very light clothing.',
    ],
    tips: [],
    source: { name: 'Immigration Department photo requirements', url: 'https://www.immd.gov.hk/eng/residents/immigration/traveldoc/photorequirements.html' },
  },
  cn: {
    label: 'China visa (33 × 48 mm)',
    w: 33, h: 48, head: [28, 33], crown: 4, bg: WHITE,
    digital: null,
    rules: [
      'Printed: 33 × 48 mm. Head 15 to 22 mm wide and 28 to 33 mm from chin to crown.',
      'White background with no frame. Colour, taken in the last 6 months.',
      'Neutral expression, eyes open, lips closed, ears visible.',
      'Glasses allowed, but not thick-rimmed, tinted or with glare.',
      'Head coverings only for religious reasons, with your whole face visible.',
    ],
    tips: ['Online visa forms set their own pixel size. Follow the instructions on the form.'],
    source: { name: 'Chinese Consulate General in Los Angeles', url: 'https://losangeles.china-consulate.gov.cn/eng/visa/chinavisa/201611/t20161122_5421687.htm' },
  },
  eu: {
    label: 'Schengen visa / EU (35 × 45 mm)',
    w: 35, h: 45, head: [32, 36], crown: 3, bg: LIGHT_GREY,
    digital: null,
    rules: [
      'Printed: 35 × 45 mm, full-face view, showing your current appearance.',
      'No sunglasses. No head covering except for religious or health reasons, as long as you can be identified.',
      'Plain, light background with even lighting (ICAO standard).',
    ],
    tips: ['Each Schengen country\'s consulate can add its own rules. Check the embassy you\'re applying to.'],
    source: { name: 'Czech Ministry of Foreign Affairs (Schengen photo rules)', url: 'https://mzv.gov.cz/jnp/en/information_for_aliens/supporting_documents_overview/photo.html' },
  },
};

export const OFFICIAL_HOSTS = ['gov.sg', 'gov.my', 'gov.uk', 'state.gov', 'gov.in', 'gov.au', 'canada.ca', 'gov.hk', 'gov.cn', 'gov.cz'];
