// Industry templates for VIDORA Director: a ready advert for a kind of Nigerian business. The customer fills in four
// boxes (business name, what they sell, city, phone or website) and gets six written scenes at once, with no AI call,
// so templates work even when the free AI planner is busy. Longer adverts ask the AI, guided by the template.
//
// Shots never contain the business name or the phone number: video models draw words badly, so names and numbers go in
// the captions and the voice. {name} {offer} {city} {contact} are filled in from the four boxes.

import { type Plan, type Scene, cleanPlan, planVideo, SCENE_SECONDS } from "./planner.js";
import type { LangId } from "./languages.js";

export interface TemplateFields { name: string; offer: string; city: string; contact: string }
interface Template {
  id: string;
  label: string;
  emoji: string;
  offerHint: string; // shown in the "what you sell" box as an example
  tags: string[];
  scenes: Scene[]; // six beats; the last one is the call to action
}

const LOOK = "Photorealistic, cinematic commercial, natural skin tones, no on-screen text";

export const TEMPLATES: Template[] = [
  {
    id: "restaurant", label: "Restaurant & food", emoji: "🍲", offerHint: "jollof rice, grilled chicken and small chops", tags: ["food", "restaurant", "naijafood", "foodie"],
    scenes: [
      { shot: `Steam rising from a freshly served plate of {offer} on a wooden table in a bright Nigerian restaurant, slow dolly-in close-up. ${LOOK}.`, caption: "Hungry?", voice: "Hungry? We've got you covered." },
      { shot: `A smiling Nigerian chef in a clean white uniform cooking {offer} in a busy modern kitchen, flames under the pan, handheld tracking shot. ${LOOK}.`, caption: "Freshly made every day", voice: "Fresh food, cooked every day." },
      { shot: `Friends laughing and sharing {offer} at a table in a warm, lively restaurant in {city}, golden evening light, side tracking shot. ${LOOK}.`, caption: "Great food, great company", voice: "Bring your friends and family." },
      { shot: `A delivery rider handing a neatly packed food bag to a happy young woman at her front door in {city}, daylight, medium shot. ${LOOK}.`, caption: "Dine in or order out", voice: "Dine in, take away or order delivery." },
      { shot: `Overhead top-down shot of a table full of colourful Nigerian dishes including {offer}, hands reaching in, slowly rotating. ${LOOK}.`, caption: "{name}", voice: "{name}, real taste every time." },
      { shot: `A friendly waitress smiling at the camera holding a plate of {offer} at the entrance of a welcoming restaurant, slow push-in. ${LOOK}.`, caption: "Order now: {contact}", voice: "Order now on {contact}." },
    ],
  },
  {
    id: "salon", label: "Hair & beauty", emoji: "💇🏾‍♀️", offerHint: "braids, wigs, nails and makeup", tags: ["beauty", "hair", "salon", "naijabeauty"],
    scenes: [
      { shot: `A young Nigerian woman looking at her tired hair in a mirror at home, then smiling with an idea, soft morning light, close-up. ${LOOK}.`, caption: "Time for a new look?", voice: "Ready for a new look?" },
      { shot: `A skilled stylist working on {offer} in a stylish, clean beauty salon in {city}, careful hands in close-up, rack focus. ${LOOK}.`, caption: "Expert hands", voice: "Our stylists know exactly what you need." },
      { shot: `A relaxed client in a salon chair being pampered, gentle music mood, warm studio lighting, slow dolly-in. ${LOOK}.`, caption: "Relax, we've got you", voice: "Sit back and relax." },
      { shot: `Before-and-after reveal: a woman turns her chair around to face the mirror showing her finished {offer}, delighted expression, medium shot. ${LOOK}.`, caption: "Look your best", voice: "Walk out looking your very best." },
      { shot: `Three happy, well-groomed Nigerian women walking out of a modern salon together, confident, golden-hour street in {city}, tracking shot. ${LOOK}.`, caption: "{name}", voice: "{name}, beauty done right." },
      { shot: `A smiling salon owner in a neat apron at the reception of a bright salon, welcoming gesture to the camera, slow push-in. ${LOOK}.`, caption: "Book now: {contact}", voice: "Book your appointment on {contact}." },
    ],
  },
  {
    id: "realestate", label: "Real estate", emoji: "🏠", offerHint: "2 and 3 bedroom flats and land with C of O", tags: ["realestate", "property", "lagosproperty", "homes"],
    scenes: [
      { shot: `Smooth drone shot rising over a modern, well-planned Nigerian estate with paved roads and green trees in {city}, sunny day. ${LOOK}.`, caption: "Your dream home awaits", voice: "Looking for a place to call home?" },
      { shot: `A young Nigerian couple walking into a bright, empty, newly finished living room with large windows, amazed smiles, tracking shot. ${LOOK}.`, caption: "{offer}", voice: "We have {offer}." },
      { shot: `Slow glide through a modern fitted kitchen and spacious bedroom with clean finishes, soft natural light. ${LOOK}.`, caption: "Quality finishes", voice: "Built with quality you can see." },
      { shot: `A professional Nigerian estate agent in a suit shaking hands with a happy family in front of a new house, golden-hour light. ${LOOK}.`, caption: "Genuine documents", voice: "Genuine documents, no stories." },
      { shot: `Children playing safely on a quiet estate street while parents watch from the porch of a new home, warm evening light, wide shot. ${LOOK}.`, caption: "{name}", voice: "{name}, building better homes." },
      { shot: `The estate agent smiling at the camera in front of a beautiful finished home in {city}, holding house keys up, slow push-in. ${LOOK}.`, caption: "Inspect today: {contact}", voice: "Book an inspection on {contact}." },
    ],
  },
  {
    id: "fashion", label: "Fashion & boutique", emoji: "👗", offerHint: "ready-to-wear Ankara, native wear and shoes", tags: ["fashion", "ankara", "naijafashion", "style"],
    scenes: [
      { shot: `A stylish young Nigerian woman twirling in colourful {offer} on a sunny {city} street, slow motion, tracking shot. ${LOOK}.`, caption: "New collection is here", voice: "Our new collection is here." },
      { shot: `Close-up of fabric details and fine stitching on {offer} on a mannequin in a chic boutique, rack focus, soft light. ${LOOK}.`, caption: "Made with care", voice: "Quality you can feel." },
      { shot: `A confident Nigerian man in elegant {offer} adjusting his cuffs in a boutique mirror, warm studio lighting, medium shot. ${LOOK}.`, caption: "Something for everyone", voice: "Something for him and for her." },
      { shot: `Friends trying on outfits and laughing in a bright, modern boutique full of clothes racks, handheld shot. ${LOOK}.`, caption: "Shop in store or online", voice: "Shop in store or order online." },
      { shot: `Fashion runway-style walk of three models in {offer} toward the camera at an outdoor event, golden hour. ${LOOK}.`, caption: "{name}", voice: "{name}, dress to impress." },
      { shot: `A smiling boutique owner holding up a beautiful outfit at the shop counter, looking at the camera, slow push-in. ${LOOK}.`, caption: "Order now: {contact}", voice: "Order now on {contact}." },
    ],
  },
  {
    id: "shop", label: "Supermarket & shop", emoji: "🛒", offerHint: "groceries, provisions and household items", tags: ["shopping", "supermarket", "deals", "naija"],
    scenes: [
      { shot: `A busy Nigerian mother pushing a trolley into a clean, well-stocked supermarket in {city}, bright lights, tracking shot. ${LOOK}.`, caption: "Everything you need", voice: "Everything you need, in one place." },
      { shot: `Neat shelves full of {offer}, a hand picking items into a basket, close-up with rack focus. ${LOOK}.`, caption: "{offer}", voice: "From {offer}." },
      { shot: `A friendly cashier smiling while packing items for a happy customer at the checkout, medium shot, warm light. ${LOOK}.`, caption: "Good prices, good service", voice: "Good prices and friendly service." },
      { shot: `A family unloading full shopping bags from a car at home, children helping, late afternoon sun, handheld shot. ${LOOK}.`, caption: "Shop and smile", voice: "Your whole family will thank you." },
      { shot: `Wide shot of the bright supermarket front in {city} with customers walking in and out, evening light. ${LOOK}.`, caption: "{name}", voice: "{name}, always open for you." },
      { shot: `The shop owner in a branded apron smiling at the camera between full shelves, welcoming gesture, slow push-in. ${LOOK}.`, caption: "Visit or call: {contact}", voice: "Visit us today or call {contact}." },
    ],
  },
  {
    id: "event", label: "Events & parties", emoji: "🎉", offerHint: "weddings, birthdays, decor and catering", tags: ["events", "party", "naijawedding", "decor"],
    scenes: [
      { shot: `A beautifully decorated Nigerian event hall with flowers, gold chairs and soft lights before guests arrive, slow drone glide. ${LOOK}.`, caption: "Make it unforgettable", voice: "Planning a big day?" },
      { shot: `Guests in colourful aso ebi dancing joyfully at a celebration in {city}, confetti in the air, handheld tracking shot. ${LOOK}.`, caption: "{offer}", voice: "We handle {offer}." },
      { shot: `Event planners arranging table settings and centrepieces with care, close-up of hands and details, soft light. ${LOOK}.`, caption: "Every detail covered", voice: "Every detail, taken care of." },
      { shot: `A happy couple cutting a tall elegant cake as friends cheer, warm evening light, medium shot. ${LOOK}.`, caption: "Moments to remember", voice: "So you can enjoy every moment." },
      { shot: `Wide shot of a lively outdoor party with fairy lights and a dancing crowd at night. ${LOOK}.`, caption: "{name}", voice: "{name}, we make it special." },
      { shot: `A smiling event planner with a clipboard in a finished, glowing event hall, looking at the camera, slow push-in. ${LOOK}.`, caption: "Book your date: {contact}", voice: "Book your date on {contact}." },
    ],
  },
  {
    id: "school", label: "School & lessons", emoji: "🎓", offerHint: "nursery, primary and secondary school, WAEC lessons", tags: ["school", "education", "learning", "naijaschools"],
    scenes: [
      { shot: `Happy Nigerian children in neat school uniforms walking into a clean, colourful school compound in {city}, morning sun, tracking shot. ${LOOK}.`, caption: "Give them the best start", voice: "Give your child the best start." },
      { shot: `A caring teacher helping a pupil at her desk in a bright, modern classroom, close-up of smiles, soft light. ${LOOK}.`, caption: "{offer}", voice: "We offer {offer}." },
      { shot: `Students working together on a science experiment in a well-equipped lab, curious faces, handheld shot. ${LOOK}.`, caption: "Learning that sticks", voice: "Hands-on learning that sticks." },
      { shot: `Pupils playing football and laughing on a safe, green school field, golden afternoon light, wide shot. ${LOOK}.`, caption: "Safe and caring", voice: "A safe and caring environment." },
      { shot: `Proud parents hugging their child holding a certificate at a school prize-giving, warm light, medium shot. ${LOOK}.`, caption: "{name}", voice: "{name}, where children shine." },
      { shot: `A friendly head teacher standing at the school gate welcoming families, looking at the camera, slow push-in. ${LOOK}.`, caption: "Admission open: {contact}", voice: "Admission is open. Call {contact}." },
    ],
  },
  {
    id: "tech", label: "Tech & web services", emoji: "💻", offerHint: "websites, hosting and business email", tags: ["tech", "website", "smallbusiness", "naijatech"],
    scenes: [
      { shot: `A stressed Nigerian shop owner looking at a slow, frozen laptop at her desk in {city}, then sighing, soft window light, close-up. ${LOOK}.`, caption: "Is your business online?", voice: "Is your business ready for the internet?" },
      { shot: `A focused young Nigerian developer working on a laptop in a bright modern office, abstract glowing lines on screen, slow dolly-in. ${LOOK}.`, caption: "{offer}", voice: "We take care of {offer} for you." },
      { shot: `The shop owner now smiling as customers' orders arrive on her phone, pleased, medium shot, warm light. ${LOOK}.`, caption: "More customers online", voice: "Bring in more customers, day and night." },
      { shot: `A friendly support agent with a headset helping a client on a video call, clean office, handheld shot. ${LOOK}.`, caption: "Real support, fast", voice: "Real people, fast support." },
      { shot: `Wide shot of a young Black Nigerian tech team high-fiving in a modern office with city views, golden hour. ${LOOK}.`, caption: "{name}", voice: "{name}, technology made simple." },
      { shot: `A confident business owner closing her laptop and smiling at the camera in her shop, slow push-in. ${LOOK}.`, caption: "Get started: {contact}", voice: "Get started today at {contact}." },
    ],
  },
  {
    id: "hosting", label: "Cloud hosting & domains", emoji: "☁️", offerHint: "web hosting, domain names, free SSL and business email", tags: ["webhosting", "cloudhosting", "domains", "naijatech", "smallbusiness"],
    scenes: [
      { shot: `A frustrated Nigerian business owner watching a website loading spinner on her laptop that never finishes, late evening in her {city} office, close-up of her face lit by the screen. ${LOOK}.`, caption: "Website slow or always down?", voice: "Is your website slow, or always down?" },
      { shot: `Slow dolly through a clean, modern data centre with rows of server racks and soft blue status lights, cool cinematic light. ${LOOK}.`, caption: "{offer}", voice: "We give you {offer}." },
      { shot: `The same business owner smiling as her website opens instantly on her phone and laptop side by side, bright morning light, medium shot. ${LOOK}.`, caption: "Fast and online 24/7", voice: "Fast, secure and online day and night." },
      { shot: `A friendly Nigerian support engineer with a headset chatting with a customer on a phone video call, modern office in {city}, handheld shot. ${LOOK}.`, caption: "Local support on WhatsApp", voice: "Real local support when you need it." },
      { shot: `A young entrepreneur paying on his phone with a happy nod, then high-fiving his business partner in a bright co-working space, golden-hour light. ${LOOK}.`, caption: "{name}", voice: "{name}. Pay in Naira, grow online." },
      { shot: `A confident Nigerian woman in smart business clothes closing her laptop and smiling at the camera in a modern office, slow push-in. ${LOOK}.`, caption: "Get online: {contact}", voice: "Get your business online at {contact}." },
    ],
  },
  {
    id: "software", label: "Software & app development", emoji: "🧑🏾‍💻", offerHint: "websites, mobile apps and business software", tags: ["software", "appdevelopment", "webdesign", "naijatech", "startup"],
    scenes: [
      { shot: `A busy Nigerian business owner buried in paper files and notebooks on a cluttered desk in {city}, sighing, soft window light, close-up. ${LOOK}.`, caption: "Still running on paper?", voice: "Still running your business on paper?" },
      { shot: `A focused young Nigerian developer coding on two screens in a bright modern studio, abstract colourful app layouts on the screens, slow dolly-in. ${LOOK}.`, caption: "{offer}", voice: "We build {offer}." },
      { shot: `A product team sketching app screens on a glass wall with sticky notes, collaborating and smiling, handheld shot. ${LOOK}.`, caption: "Designed around you", voice: "Designed around how you work." },
      { shot: `The business owner now tapping through a clean app on her phone while customers are served quickly in her shop, warm light, medium shot. ${LOOK}.`, caption: "Work faster, sell more", voice: "Work faster and serve more customers." },
      { shot: `Wide shot of a young Black Nigerian tech team celebrating a launch around a laptop in a modern office at sunset. ${LOOK}.`, caption: "{name}", voice: "{name}, we build what you need." },
      { shot: `A smiling lead developer turning from her laptop to the camera in a bright office, slow push-in. ${LOOK}.`, caption: "Let's build it: {contact}", voice: "Tell us your idea on {contact}." },
    ],
  },
  {
    id: "ictschool", label: "ICT training & computer school", emoji: "🖥️", offerHint: "computer training, coding classes and certificates", tags: ["ict", "coding", "techskills", "learntocode", "naijatech"],
    scenes: [
      { shot: `A young Nigerian school leaver scrolling job adverts on his phone, thoughtful, sitting on a bench in {city}, afternoon light, close-up. ${LOOK}.`, caption: "Ready for a tech career?", voice: "Want a skill that pays?" },
      { shot: `A bright computer lab full of young students at desktops, a friendly instructor guiding them, slow tracking shot. ${LOOK}.`, caption: "{offer}", voice: "We offer {offer}." },
      { shot: `Close-up of a student's hands typing code, then her face lighting up as her program works, soft screen glow. ${LOOK}.`, caption: "Learn by doing", voice: "Hands-on classes, real projects." },
      { shot: `Graduates in smart clothes holding certificates and smiling with their instructor, warm light, medium shot. ${LOOK}.`, caption: "Get certified", voice: "Finish with a certificate you can use." },
      { shot: `The former student now working confidently at a laptop in a modern office, colleagues around, golden-hour light. ${LOOK}.`, caption: "{name}", voice: "{name}, skills for the future." },
      { shot: `A smiling instructor at the door of the computer lab, welcoming gesture to the camera, slow push-in. ${LOOK}.`, caption: "Enrol now: {contact}", voice: "Enrol now. Call {contact}." },
    ],
  },
  {
    id: "gadgets", label: "Phones, gadgets & repairs", emoji: "📱", offerHint: "phones, laptops, accessories and fast repairs", tags: ["phones", "gadgets", "phonerepair", "laptops", "naija"],
    scenes: [
      { shot: `A young Nigerian man looking sadly at his phone with a cracked screen at a busy {city} bus stop, daylight, close-up. ${LOOK}.`, caption: "Cracked screen? Old phone?", voice: "Cracked screen, or time for a new phone?" },
      { shot: `A neat gadget shop with glass counters full of {offer}, bright lights, slow sideways glide. ${LOOK}.`, caption: "{offer}", voice: "We have {offer}." },
      { shot: `A skilled technician carefully repairing a smartphone at a clean workbench with small tools, close-up with rack focus. ${LOOK}.`, caption: "Fixed fast, done right", voice: "Fixed fast, done right." },
      { shot: `The young man happily receiving his repaired phone at the counter and testing it with a big smile, warm light, medium shot. ${LOOK}.`, caption: "Genuine parts, fair prices", voice: "Genuine parts and fair prices." },
      { shot: `Friends unboxing a new phone and laptop together, excited, bright living room, handheld shot. ${LOOK}.`, caption: "{name}", voice: "{name}, your gadget plug." },
      { shot: `The shop owner smiling at the camera behind a counter full of gadgets, thumbs up, slow push-in. ${LOOK}.`, caption: "Visit or call: {contact}", voice: "Visit us or call {contact}." },
    ],
  },
  {
    id: "installations", label: "CCTV, solar & installations", emoji: "📹", offerHint: "CCTV, solar panels, inverters and networking", tags: ["solar", "cctv", "inverter", "security", "naija"],
    scenes: [
      { shot: `A Nigerian family sitting in a dark living room during a power cut, lit by a phone torch, sighing, night, close-up. ${LOOK}.`, caption: "Tired of no light?", voice: "Tired of no light, and worried about security?" },
      { shot: `Installers in safety gear fitting solar panels on a house roof in {city} under a bright blue sky, drone shot. ${LOOK}.`, caption: "{offer}", voice: "We install {offer}." },
      { shot: `A technician mounting a modern security camera on a wall and checking it on a tablet, daylight, medium shot. ${LOOK}.`, caption: "Professional installation", voice: "Neat, professional installation." },
      { shot: `The family now relaxing in a bright, powered living room at night, fan running, children watching TV, warm light. ${LOOK}.`, caption: "Power and peace of mind", voice: "Steady power and peace of mind." },
      { shot: `A homeowner checking clear CCTV footage of his compound on his phone and nodding, satisfied, evening light. ${LOOK}.`, caption: "{name}", voice: "{name}, we keep you on and safe." },
      { shot: `The lead installer in a branded work shirt smiling at the camera beside an inverter set-up, slow push-in. ${LOOK}.`, caption: "Free survey: {contact}", voice: "Book a free survey on {contact}." },
    ],
  },
  {
    id: "health", label: "Pharmacy & clinic", emoji: "💊", offerHint: "medicines, tests and doctor consultations", tags: ["health", "pharmacy", "clinic", "wellness"],
    scenes: [
      { shot: `A Nigerian mother caring for her child at home who has a mild cold, concerned but calm, soft morning light, close-up. ${LOOK}.`, caption: "Your health matters", voice: "When your family's health matters," },
      { shot: `A professional pharmacist in a white coat explaining medicine to a customer at a clean, bright pharmacy counter in {city}, medium shot. ${LOOK}.`, caption: "{offer}", voice: "we're here with {offer}." },
      { shot: `A friendly doctor with a stethoscope checking a smiling elderly man in a modern consulting room, soft light. ${LOOK}.`, caption: "Trusted professionals", voice: "Trusted, qualified professionals." },
      { shot: `Neat, well-organised shelves of medicines in a modern pharmacy, slow sideways glide, clean light. ${LOOK}.`, caption: "Genuine products only", voice: "Genuine products, every time." },
      { shot: `A healthy, happy Nigerian family walking in a park together, laughing, golden-hour light, tracking shot. ${LOOK}.`, caption: "{name}", voice: "{name}, caring for you." },
      { shot: `The pharmacist smiling at the camera at the pharmacy entrance, welcoming gesture, slow push-in. ${LOOK}.`, caption: "Visit or call: {contact}", voice: "Visit us or call {contact}." },
    ],
  },
  {
    id: "logistics", label: "Delivery & logistics", emoji: "📦", offerHint: "same-day delivery across the city and interstate", tags: ["delivery", "logistics", "dispatch", "smallbusiness"],
    scenes: [
      { shot: `A small business owner in {city} packing an order into a box at her shop and checking the time, busy mood, close-up. ${LOOK}.`, caption: "Need it delivered fast?", voice: "Need your orders delivered fast?" },
      { shot: `A dispatch rider in a bright safety vest and helmet starting a motorbike with a delivery box, city street, tracking shot. ${LOOK}.`, caption: "{offer}", voice: "We offer {offer}." },
      { shot: `Smooth drone shot following a delivery van moving through {city} traffic, daytime, wide view. ${LOOK}.`, caption: "On time, every time", voice: "On time, every time." },
      { shot: `A smiling customer receiving a parcel at her door and signing on the rider's phone, warm daylight, medium shot. ${LOOK}.`, caption: "Safe and tracked", voice: "Safe, tracked and handled with care." },
      { shot: `A neat warehouse with staff sorting parcels on shelves, organised and busy, handheld shot. ${LOOK}.`, caption: "{name}", voice: "{name}, we deliver." },
      { shot: `The dispatch rider giving a thumbs-up to the camera beside his motorbike, golden-hour street, slow push-in. ${LOOK}.`, caption: "Book a pickup: {contact}", voice: "Book a pickup on {contact}." },
    ],
  },
  {
    id: "church", label: "Church & programme", emoji: "⛪", offerHint: "Sunday service and our special programme", tags: ["church", "worship", "faith", "community"],
    scenes: [
      { shot: `Sunrise over a peaceful church building in {city} with people arriving in their best clothes, warm light, wide drone shot. ${LOOK}.`, caption: "You are welcome", voice: "You are welcome to join us." },
      { shot: `A joyful choir in matching robes singing with raised hands, warm stage lights, slow dolly-in. ${LOOK}.`, caption: "{offer}", voice: "Come for {offer}." },
      { shot: `A congregation worshipping together, families side by side, soft light through windows, side tracking shot. ${LOOK}.`, caption: "Come as you are", voice: "Come as you are." },
      { shot: `Church members greeting and hugging newcomers at the door with big smiles, daylight, medium shot. ${LOOK}.`, caption: "A family for you", voice: "There's a family waiting for you." },
      { shot: `Children in a bright Sunday school room singing and clapping with their teacher, warm light. ${LOOK}.`, caption: "{name}", voice: "{name}." },
      { shot: `A smiling pastor at the church entrance, open arms, looking at the camera, slow push-in, golden light. ${LOOK}.`, caption: "Details: {contact}", voice: "For details, call {contact}." },
    ],
  },
  {
    id: "cars", label: "Cars & mechanics", emoji: "🚗", offerHint: "clean used cars, servicing and repairs", tags: ["cars", "autos", "mechanic", "naijacars"],
    scenes: [
      { shot: `A frustrated Nigerian man beside his broken-down car on a {city} roadside, bonnet open, afternoon heat, medium shot. ${LOOK}.`, caption: "Car giving you trouble?", voice: "Car giving you trouble?" },
      { shot: `Skilled mechanics in clean overalls working on an engine in a tidy, well-lit workshop, close-up of tools, rack focus. ${LOOK}.`, caption: "{offer}", voice: "We offer {offer}." },
      { shot: `Row of shiny, clean cars in a neat car lot, slow sideways glide, bright sunlight reflecting on paint. ${LOOK}.`, caption: "Quality you can trust", voice: "Quality you can trust." },
      { shot: `A happy customer receiving car keys and shaking hands with the dealer, smiling, golden-hour light, medium shot. ${LOOK}.`, caption: "Drive away happy", voice: "Drive away happy." },
      { shot: `A clean car driving smoothly along a scenic road in {city} at sunset, drone tracking shot. ${LOOK}.`, caption: "{name}", voice: "{name}, keeping you moving." },
      { shot: `The workshop owner wiping his hands and smiling at the camera beside a gleaming car, slow push-in. ${LOOK}.`, caption: "Call us: {contact}", voice: "Call us on {contact}." },
    ],
  },
];

export const templateList = () => TEMPLATES.map((t) => ({ id: t.id, label: t.label, emoji: t.emoji, offerHint: t.offerHint }));

const fill = (s: string, f: TemplateFields) => s.replace(/\{(name|offer|city|contact)\}/g, (_m, k: keyof TemplateFields) => f[k]);
// What the narrator says for the contact: a website as words, never a phone number or email read out (they sound
// robotic and are hard to catch; the caption shows them).
export function spokenContact(c: string): string {
  const t = c.trim();
  if (/@/.test(t)) return "the email on your screen";
  if (/^[+\d][\d\s()-]{6,}$/.test(t)) return "the number on your screen";
  return t.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/.*$/, "").replace(/\./g, " dot ");
}
const say = (s: string, f: TemplateFields) => fill(s, { ...f, contact: spokenContact(f.contact) });
// A line with an empty box in it reads badly ("Call us on ."), so it is replaced with a plain one.
const usable = (s: string, f: TemplateFields) => !/\{contact\}/.test(s) || !!f.contact;

// The idea text written into the Director's idea box (and given to the AI for adverts longer than six scenes).
export function templateIdea(id: string, f: TemplateFields): string {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) return "";
  return `Advert for ${f.name}, a ${t.label.toLowerCase()} business in ${f.city}. We offer ${f.offer}.${f.contact ? ` Contact: ${f.contact}.` : ""}`;
}

export async function templatePlan(id: string, f: TemplateFields, seconds: number, ratio: string, language: LangId = "en"): Promise<Plan | null> {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) return null;
  const count = Math.max(1, Math.round(seconds / SCENE_SECONDS));
  const city = f.city || "Lagos";
  const fields = { ...f, city };
  if (count > t.scenes.length) {
    // Longer than the template: the AI writes it, told what the template is about.
    const plan = await planVideo(`${templateIdea(id, fields)} Show it the way a ${t.label.toLowerCase()} advert would.`, seconds, { ratio, language });
    return plan;
  }
  // Shorter adverts keep the opening, the offer, then the name and the call to action at the end.
  const order = count >= 6 ? [0, 1, 2, 3, 4, 5] : count === 5 ? [0, 1, 2, 4, 5] : count === 4 ? [0, 1, 4, 5] : count === 3 ? [0, 1, 5] : count === 2 ? [1, 5] : [5];
  const scenes = order.map((i) => {
    const s = t.scenes[i];
    if (!usable(s.caption, fields) || !usable(s.voice, fields)) return { shot: fill(s.shot, fields), caption: fields.name, voice: `${fields.name}. Visit us today.` };
    return { shot: fill(s.shot, fields), caption: fill(s.caption, fields), voice: say(s.voice, fields) };
  });
  const cityTag = city.replace(/[^a-z0-9]/gi, "").toLowerCase();
  const nameTag = fields.name.replace(/[^a-z0-9]/gi, "");
  const where = fields.contact ? ` ${fields.contact}` : "";
  return {
    ...cleanPlan({
      title: `${fields.name} — ${t.label}`,
      scenes,
      posts: {
        youtube: { title: `${fields.name} | ${fields.offer} in ${city}`, description: `${fields.name} offers ${fields.offer} in ${city}.${where ? ` Contact us:${where}.` : ""}`, tags: [...t.tags, cityTag, nameTag.toLowerCase()] },
        tiktok: { caption: `${fields.offer} in ${city} 🔥${where ? ` Contact:${where}` : ""}`, hashtags: [nameTag, ...t.tags, cityTag] },
        instagram: { caption: `${fields.name}: ${fields.offer} in ${city}. ✨${where ? ` Contact us:${where}` : ""}`, hashtags: [nameTag, ...t.tags, cityTag, "naija"] },
        facebook: { caption: `${fields.name} offers ${fields.offer} in ${city}.${where ? ` Call or message us:${where}.` : ""}` },
      },
    }, count, "built-in"),
    by: "template",
  };
}
