// The people's wishes. Each is heard once in a campaign. `say` is what is spoken, `text` what is shown.
// A choice may cost gold or food, change happiness or the number of people, raise a building,
// add a soldier, pay off some days later, or bind the king to a promise (a place to be taken).
const C = (label, effect = {}) => ({ label, ...effect });

export const PETITIONS = [
  {
    id: 'paani', who: 'woman', when: (s) => !s.count('kuan') && s.free() > 0,
    say: 'महाराज, गाँव का कुआँ सूख रहा है। नदी से पानी ढोते-ढोते कमर टूट गई।',
    text: 'Maharaj, gaon ka kuan sookh raha hai. Nadi se paani dhote-dhote kamar toot gayi.',
    choices: [C('Naya kuan khudwayein', { build: 'kuan', happy: 4 }), C('Abhi nahi', { happy: -5 })],
  },
  {
    id: 'anaj', who: 'man', when: (s) => s.food < 70,
    say: 'कोठार खाली हो रहे हैं महाराज। अगले महीने बच्चे क्या खाएँगे?',
    text: 'Kothaar khaali ho rahe hain Maharaj. Agle mahine bachche kya khayenge?',
    choices: [C('Bahar se anaj mangwayein', { gold: -120, food: 90, happy: 4 }), C('Naya khet jutwayein', { build: 'khet', happy: 2 }), C('Sabr rakho', { happy: -7 })],
  },
  {
    id: 'lagaan', who: 'man', when: (s) => s.tax === 3,
    say: 'महाराज, भारी लगान ने कमर तोड़ दी है। कुछ रहम कीजिए।',
    text: 'Maharaj, bhaari lagaan ne kamar tod di hai. Kuchh reham kijiye.',
    choices: [C('Lagaan theek kar dein', { tax: 2, happy: 6 }), C('Ek din ki maafi', { gold: -60, happy: 5 }), C('Khazana zaroori hai', { happy: -9 })],
  },
  {
    id: 'chor', who: 'guard',
    say: 'महाराज, एक आदमी अनाज चुराते पकड़ा गया। कहता है बच्चे भूखे थे।',
    text: 'Maharaj, ek aadmi anaj churaate pakda gaya. Kehta hai bachche bhookhe the.',
    choices: [
      C('Qaid mein daalo', { happy: -3, food: 8 }),
      C('Maaf karo, fauj mein kaam do', { happy: 3, later: { days: 2, soldier: 'spearman', news: 'Maaf kiya hua aadmi aapki fauj mein shaamil ho gaya' } }),
      C('Anaj dekar ghar bhejo', { food: -25, happy: 6 }),
    ],
  },
  {
    id: 'shaadi', who: 'woman',
    say: 'मेरी बेटी की शादी है महाराज, पर घर में एक दाना नहीं।',
    text: 'Meri beti ki shaadi hai Maharaj, par ghar mein ek daana nahi.',
    choices: [C('Sona dijiye', { gold: -60, happy: 6 }), C('Anaj dijiye', { food: -30, happy: 4 }), C('Abhi mumkin nahi', { happy: -3 })],
  },
  {
    id: 'vidhwa', who: 'woman', when: (s) => s.day > 1,
    say: 'मेरा पति आपकी जंग में मारा गया। अब चूल्हा कैसे जलेगा?',
    text: 'Mera pati aapki jang mein maara gaya. Ab chulha kaise jalega?',
    choices: [C('Har mahine pension', { gold: -90, happy: 9 }), C('Ek saal ka anaj', { food: -35, happy: 5 }), C('Jang mein yahi hota hai', { happy: -10 })],
  },
  {
    id: 'vaid', who: 'man',
    say: 'गाँव में बुखार फैल रहा है महाराज। वैद बुलाना पड़ेगा।',
    text: 'Gaon mein bukhaar phail raha hai Maharaj. Vaid bulana padega.',
    choices: [C('Shahi vaid bhejein', { gold: -110, happy: 6 }), C('Jadi-booti se kaam chalao', { food: -20, happy: 1, pop: -1 }), C('Kuchh nahi kar sakte', { pop: -4, happy: -8 })],
  },
  {
    id: 'bhediye', who: 'man',
    say: 'रात को भेड़िये भेड़ें उठा ले जाते हैं महाराज।',
    text: 'Raat ko bhediye bhedein utha le jaate hain Maharaj.',
    choices: [C('Pehredaar rakhwayein', { gold: -50, happy: 4 }), C('Pehre ka burj banwayein', { build: 'burj', happy: 3 }), C('Khud sambhalo', { food: -18, happy: -5 })],
  },
  {
    id: 'loha', who: 'man',
    say: 'लोहा खत्म है महाराज। हल और तलवार, दोनों का काम रुक गया।',
    text: 'Loha khatm hai Maharaj. Hal aur talwar, dono ka kaam ruk gaya.',
    choices: [C('Loha khareedein', { gold: -90, food: 30, happy: 3 }), C('Purane auzaar chalao', { food: -20, happy: -3 })],
  },
  {
    id: 'beta', who: 'man',
    say: 'मेरा बेटा आपकी फ़ौज में भर्ती होना चाहता है, महाराज।',
    text: 'Mera beta aapki fauj mein bharti hona chahta hai, Maharaj.',
    choices: [C('Fauj mein swagat hai', { soldier: 'guard', happy: 2 }), C('Pehle khet sambhale', { food: 30 })],
  },
  {
    id: 'vyapari', who: 'man',
    say: 'दूर देश से आया व्यापारी हूँ। कर में छूट मिले तो यहीं बाज़ार लगाऊँ।',
    text: 'Door desh se aaya vyapari hoon. Kar mein chhoot mile to yahin bazaar lagaun.',
    choices: [
      C('Chhoot manzoor', { gold: -30, happy: 2, later: { days: 2, gold: 160, news: 'Vyapari ka kaarobar chala: khazane mein 160 sona' } }),
      C('Poora kar do', { gold: 45 }),
      C('Yahan se jao', { happy: -2 }),
    ],
  },
  {
    id: 'chhat', who: 'woman',
    say: 'प्रार्थना घर की छत टपक रही है महाराज। बारिश में बैठ भी नहीं सकते।',
    text: 'Prarthna ghar ki chhat tapak rahi hai Maharaj. Baarish mein baith bhi nahi sakte.',
    choices: [C('Marammat karwayein', { gold: -70, happy: 6 }), C('Agle saal', { happy: -4 })],
  },
  {
    id: 'mela', who: 'man', when: (s) => s.food > 110 && s.day > 1,
    say: 'फ़सल अच्छी हुई है महाराज! गाँव में मेला लगवा दीजिए।',
    text: 'Fasal achchhi hui hai Maharaj! Gaon mein mela lagwa dijiye.',
    choices: [C('Mela lagao!', { gold: -100, food: -30, happy: 12, fair: true }), C('Jang ke din hain', { happy: -4 })],
  },
  {
    id: 'medh', who: 'man',
    say: 'पड़ोसी ने रातोंरात मेरे खेत की मेड़ खिसका दी, महाराज। इंसाफ़ कीजिए।',
    text: 'Padosi ne raaton-raat mere khet ki medh khiska di, Maharaj. Insaaf kijiye.',
    choices: [C('Zameen aadhi-aadhi', { happy: 1 }), C('Jaanch karwayein', { gold: -30, happy: 5 }), C('Aapas mein nipto', { happy: -4 })],
  },
  {
    id: 'kothri', who: 'woman', when: (s) => s.pop > s.capacity - 8 && s.free() > 0,
    say: 'हमारे घर में ग्यारह लोग एक ही कोठरी में सोते हैं, महाराज।',
    text: 'Hamare ghar mein gyarah log ek hi kothri mein sote hain, Maharaj.',
    choices: [C('Naya ghar banwayein', { build: 'ghar', happy: 4 }), C('Thoda aur sabr', { happy: -5 })],
  },
  {
    id: 'kambal', who: 'guard',
    say: 'महाराज, सिपाही रात के पहरे पर ठिठुरते हैं। कंबल चाहिए।',
    text: 'Maharaj, sipahi raat ke pehre par thithurte hain. Kambal chahiye.',
    choices: [C('Kambal aur garm khana', { gold: -60, food: -15, happy: 3, heal: true }), C('Sipahi sakht hote hain', { happy: -3 })],
  },
  {
    id: 'qaidi_beta', who: 'woman', when: (s) => !s.captured.has('harbour'),
    say: 'वाइकिंग मेरे बेटे को उठा ले गए। वो बंदरगाह पर कैद है महाराज!',
    text: 'Viking mere bete ko utha le gaye. Woh bandargah par qaid hai Maharaj!',
    choices: [C('Waada: use chhudayenge', { happy: 3, promise: 'harbour' }), C('Waada nahi kar sakta', { happy: -6 })],
  },
  {
    id: 'lakdi', who: 'man', when: (s) => !s.captured.has('jungle'),
    say: 'जंगल की वाइकिंग छावनी के डर से लकड़ी लाने नहीं जा पाते महाराज।',
    text: 'Jungle ki Viking chhavni ke dar se lakdi laane nahi ja paate Maharaj.',
    choices: [C('Waada: chhavni hatayenge', { happy: 3, promise: 'jungle' }), C('Lakdi khareed kar dein', { gold: -55, happy: 4 }), C('Door rehna', { happy: -4 })],
  },
  {
    id: 'naam', who: 'woman',
    say: 'महाराज, घर में बेटा हुआ है। उसका नाम आप रख दीजिए।',
    text: 'Maharaj, ghar mein beta hua hai. Uska naam aap rakh dijiye.',
    choices: [C('"Veer" naam rakhein', { happy: 3, pop: 1 }), C('Naam ke saath sona bhi', { gold: -30, happy: 6, pop: 1 })],
  },
  {
    id: 'bail', who: 'man',
    say: 'मेरा बूढ़ा बैल मर गया महाराज। अब हल कौन खींचेगा?',
    text: 'Mera boodha bail mar gaya Maharaj. Ab hal kaun kheenchega?',
    choices: [
      C('Naya bail dilwayein', { gold: -70, happy: 5, later: { days: 1, food: 60, news: 'Naye bail se achchhi jutai hui: +60 anaj' } }),
      C('Padosiyon se madad lo', { food: -15, happy: -3 }),
    ],
  },
  {
    id: 'aag', who: 'woman',
    say: 'कल रात रसोई से आग लगी और पूरा घर जल गया, महाराज।',
    text: 'Kal raat rasoi se aag lagi aur poora ghar jal gaya, Maharaj.',
    choices: [C('Ghar dobara banwayein', { gold: -90, happy: 7 }), C('Sirf anaj dein', { food: -20, happy: 1 }), C('Apni galti bhugto', { happy: -8, pop: -2 })],
  },
  {
    id: 'begaar', who: 'man',
    say: 'आपका अफ़सर हमसे बिना मज़दूरी काम करवाता है महाराज।',
    text: 'Aapka afsar humse bina mazdoori kaam karwata hai Maharaj.',
    choices: [C('Afsar ko hata do', { happy: 7, gold: -20 }), C('Poori mazdoori do', { gold: -70, happy: 10 }), C('Afsar sahi hai', { gold: 40, happy: -11 })],
  },
  {
    id: 'shikar', who: 'man',
    say: 'महाराज, शाही जंगल में शिकार की इजाज़त दे दीजिए।',
    text: 'Maharaj, shahi jungle mein shikaar ki ijazat de dijiye.',
    choices: [C('Ijazat hai', { food: 45, happy: 5 }), C('Shahi jungle band hai', { happy: -4 })],
  },
  {
    id: 'jadi', who: 'woman',
    say: 'मैं जड़ी-बूटियों का बाग लगाना चाहती हूँ, ताकि घायल सिपाही बचें।',
    text: 'Main jadi-bootiyon ka baag lagana chahti hoon, taaki ghayal sipahi bachein.',
    choices: [C('Madad dijiye', { gold: -45, happy: 4, heal: true }), C('Yeh fizool hai', { happy: -2 })],
  },
  {
    id: 'ole', who: 'man', when: (s) => s.day > 2,
    say: 'ओलों ने खड़ी फ़सल बर्बाद कर दी महाराज। लगान कहाँ से दें?',
    text: 'Olon ne khadi fasal barbaad kar di Maharaj. Lagaan kahan se dein?',
    choices: [C('Unka lagaan maaf', { gold: -50, happy: 8 }), C('Lagaan to dena hoga', { gold: 30, happy: -8, food: -30 })],
  },
  {
    id: 'zakhmi', who: 'guard',
    say: 'महाराज, एक ज़ख्मी वाइकिंग झाड़ियों में पड़ा मिला। क्या करें?',
    text: 'Maharaj, ek zakhmi Viking jhaadiyon mein pada mila. Kya karein?',
    choices: [
      C('Ilaaj karo', { gold: -30, later: { days: 2, gold: 130, news: 'Zakhmi Viking ne chhupa khazana bataya: +130 sona' } }),
      C('Qaid rakho', { food: -10 }),
      C('Maut ki saza', { happy: 2 }),
    ],
  },
  {
    id: 'pul', who: 'man',
    say: 'नदी का पुल कमज़ोर हो गया है महाराज। गाड़ी गिर सकती है।',
    text: 'Nadi ka pul kamzor ho gaya hai Maharaj. Gaadi gir sakti hai.',
    choices: [
      C('Marammat karwayein', { gold: -80, happy: 4, later: { days: 2, gold: 90, news: 'Pul theek hua, vyapar badha: +90 sona' } }),
      C('Abhi chalne do', { happy: -4 }),
    ],
  },
  {
    id: 'geet', who: 'man', when: (s) => s.captured.size > 0,
    say: 'आपकी जीत पर एक गीत बनाया है महाराज। सुनेंगे?',
    text: 'Aapki jeet par ek geet banaya hai Maharaj. Sunenge?',
    choices: [C('Inaam bhi lijiye', { gold: -40, happy: 7 }), C('Sirf sun lete hain', { happy: 2 })],
  },
  {
    id: 'anaath', who: 'woman',
    say: 'दो अनाथ बच्चे चौक पर भूखे सोते हैं महाराज।',
    text: 'Do anaath bachche chauk par bhookhe sote hain Maharaj.',
    choices: [C('Shahi rasoi se khana', { food: -25, happy: 8 }), C('Kisi parivaar ko saunpein', { gold: -40, happy: 6, pop: 2 }), C('Hamare paas jagah nahi', { happy: -9 })],
  },
  {
    id: 'pehra', who: 'guard', when: (s) => !s.count('burj') && s.free() > 0,
    say: 'रात में गाँव पर पहरा कम है महाराज। दुश्मन कभी भी आ सकता है।',
    text: 'Raat mein gaon par pehra kam hai Maharaj. Dushman kabhi bhi aa sakta hai.',
    choices: [C('Pehre ka burj banwayein', { build: 'burj', happy: 4 }), C('Do sipahi aur lagao', { gold: -45, happy: 3 }), C('Darne ki zaroorat nahi', { happy: -4 })],
  },
];

export const PETITION = Object.fromEntries(PETITIONS.map((p) => [p.id, p]));
