// Deterministic filler pages for the search benchmark: 10 made-up courses, 50 files each, 20 pages per file.
// The text is template prose in the vocabulary of each subject. It shares many words with the seed notes and
// the questions (samples, energy, workers, Locke, Napoleon, glucose ...) but never answers a question.
// Same seed, same bytes: the benchmark stores a hash of everything it loads.

export const FILLER_SEED = 20261223;
const FILES_PER_COURSE = 50;
const PAGES_PER_FILE = 20;
const MIN_SENTENCES = 5;
const MAX_SENTENCES = 16;

export interface FillerFile {
  course: string;
  title: string;
  weekLabel: string;
  /** Index 0 is page 1. */
  pages: string[];
}

interface Subject {
  course: string;
  concepts: string[];
  who: string[];
  sentences: string[];
}

// Most common first: `pick` favours the front of a list, which gives a realistic mix of common and rare words.
const NOUNS = [
  "people", "change", "system", "time", "reason", "process", "power", "work", "idea", "group", "result", "example",
  "problem", "growth", "state", "cost", "value", "energy", "evidence", "method", "cause", "effect", "rule", "level",
  "population", "government", "size", "difference", "source", "structure", "pattern", "market", "law", "stage",
  "theory", "role", "form", "city", "land", "trade", "money", "food", "water", "worker", "machine", "book", "price",
  "war", "church", "school", "family", "country", "century", "disease", "language", "paper", "record", "argument",
  "knowledge", "science", "history", "model", "measure", "average", "sample", "surface", "material", "limit",
  "right", "citizen", "ruler", "king", "army", "border", "crisis", "debt", "tax", "wage", "factory", "engine",
  "crop", "animal", "plant", "air", "heat", "pressure", "light", "speed", "sun", "planet", "ocean", "mountain",
  "metal", "silver", "coal", "ship", "river", "road", "harvest", "climate", "memory", "habit", "belief", "religion",
];

const ADJECTIVES = [
  "large", "small", "new", "early", "important", "common", "different", "strong", "simple", "local", "main", "public",
  "social", "political", "economic", "natural", "human", "similar", "modern", "rapid", "stable", "weak", "cheap",
  "expensive", "separate", "central", "normal", "standard", "legal", "religious", "scientific", "royal", "military",
  "industrial", "foreign", "rural", "urban", "hidden", "uneven", "gradual", "fragile", "skewed", "ancient",
];

const VERBS = [
  "changes", "explains", "supports", "limits", "increases", "reduces", "shapes", "requires", "produces", "drives",
  "controls", "measures", "follows", "replaces", "protects", "breaks", "moves", "splits", "releases", "carries",
  "organises", "spreads", "weakens", "delays", "balances", "absorbs", "exposes", "repeats",
];

const PLACES = [
  "Europe", "China", "Britain", "France", "Germany", "Spain", "India", "Egypt", "Japan", "Brazil", "Mexico", "Italy",
  "West Africa", "Persia", "the Americas", "the Netherlands", "Russia", "Korea", "Peru", "Kenya", "Canada", "Vietnam",
];

const GENERIC = [
  "The main reason {c} matters is that it {v} how {n} and {n} fit together over time.",
  "Most people assume {c} is simple, but the {a} part is how it depends on {c}.",
  "In {y}, {w} argued that {c} could not be separated from the {a} {n}.",
  "Compare {c} with {c}: the first depends on {n}, the second on {n}.",
  "A common mistake is to treat {c} as the cause of every {a} {n}.",
  "{w} used {c} to explain why the {n} kept growing after {y}.",
  "Discussion question: who gains when the {n} becomes more {a}?",
  "There are {k} steps, and each one needs a different kind of {n}.",
  "Remember that {c} describes the {n}, while {c} describes the {n}.",
  "About {k} percent of the {n} in this example came from {p}.",
  "What happens next depends on the size of the {n} and the {a} {n} around it.",
  "If the {n} is large, {c} works well; if it is small, expect {a} results.",
  "Work through the example in the handout before the next lecture on {c}.",
  "{p} is the usual case study because its {n} changed so quickly.",
  "The evidence for {c} is {a}, so give a range and say where it comes from.",
  "Between {y} and {y}, the {n} in {p} roughly doubled.",
  "Why did it happen there first? Writers point to {n}, {n} and {a} {n}.",
  "One way to think about {c} is to ask what would happen without any {n}.",
  "The {a} {n} {v} the {n}, which in turn {v} {c}.",
  "Exam tip: define {c}, give one example, and explain how it {v} the {n}.",
  "Nobody agrees on when {c} began, but {y} is a useful marker.",
  "{w} disagreed and thought the {n} did most of the work.",
  "You do not need to memorise the numbers, but know that {c} {v} the {n}.",
  "This is the same idea as {c} from last week, applied to a {a} {n}.",
  "Notice the difference between a {a} {n} and a {a} {n}.",
  "It took about {k} years for the {n} to reach {p}.",
  "The old view was that {n} {v} everything; the new view gives {c} more weight.",
  "Reading for next week: the section on {c} and the short note about {n}.",
  "In practice {c} and {c} often appear together, especially in {p}.",
  "Some {n} is lost at every stage, so the end result is smaller than you would expect.",
  "Start with the {n}, then ask how much of it {c} can really explain.",
  "The {n} was {a} in {p} but {a} in {p}.",
  "Critics said {c} made the {n} worse for ordinary people.",
  "Homework: find a {a} {n} and show how {c} {v} it.",
  "Before {y} the {n} was mostly {a}; afterwards it was not.",
  "Use {c} when you need to compare a {n} with a {n}.",
];

const SUBJECTS: Subject[] = [
  {
    course: "World History 210",
    concepts: [
      "the Roman republic", "imperial taxation", "the Silk Road", "Ottoman administration", "the Mongol conquests",
      "the Meiji restoration", "decolonisation", "the cold war", "steppe nomads", "the Mughal court", "slave revolts",
      "maritime trade", "the caliphate", "feudal lordship", "the abolition movement", "nationalism", "total war",
      "the Congress system", "peasant rebellion", "the gold trade", "missionary schools", "railway building",
      "the Atlantic slave trade", "city states", "tribute missions", "partition", "colonial rule",
    ],
    who: ["Ibn Khaldun", "Julius Caesar", "Suleiman", "Akbar", "Napoleon", "Bismarck", "Gandhi", "Genghis Khan", "Mansa Musa", "Luther"],
    sentences: [
      "The king and his army depended on {n} from the provinces, and {c} made that harder.",
      "Merchants carried silk, silver and stories, so {c} spread along the same roads.",
      "Priests and rulers fought over who could tax the {n}, and the church usually lost.",
      "A treaty signed in {y} promised peace, but {c} brought the armies back within {k} years.",
      "The revolution in {p} borrowed its language from {p} and its money from {n}.",
      "Letters sent to {w} describe hunger, disease and a {a} harvest.",
    ],
  },
  {
    course: "Political Science 101",
    concepts: [
      "federalism", "judicial review", "electoral systems", "party competition", "the social contract", "bureaucracy",
      "coalition building", "civil liberties", "interest groups", "constitutional design", "sovereignty", "legitimacy",
      "voter turnout", "authoritarian rule", "public goods", "welfare states", "international law", "deterrence",
      "agenda setting", "gerrymandering", "separation of church and state", "political parties", "veto players",
    ],
    who: ["Madison", "Hobbes", "Locke", "Kant", "Rousseau", "Weber", "Tocqueville", "Dahl", "Rawls", "Arendt"],
    sentences: [
      "Governments claim power in the name of the people, and {c} is one test of that claim.",
      "Citizens have rights on paper, but {c} decides how they are used.",
      "Branches of government share some {n} and fight over the rest.",
      "A constitution written in {y} still {v} how {p} handles {c}.",
      "Protest works when it raises the cost of {n} for the people in charge.",
      "{w} is quoted on both sides of the debate about {c}.",
    ],
  },
  {
    course: "Economics 103",
    concepts: [
      "opportunity cost", "price elasticity", "comparative advantage", "monetary policy", "inflation", "market failure",
      "consumer surplus", "fiscal policy", "monopoly pricing", "labour supply", "game theory", "externalities",
      "exchange rates", "the money supply", "productivity growth", "marginal cost", "price controls", "trade deficits",
      "human capital", "unemployment", "bank runs", "diminishing returns", "public debt",
    ],
    who: ["Adam Smith", "Keynes", "Ricardo", "Friedman", "Marx", "Hayek", "Robinson", "Becker", "Ostrom", "Malthus"],
    sentences: [
      "When wages rise, firms buy machines or move, and {c} tells you which.",
      "Factories, workers and energy all have a price, so {c} shows up in every budget.",
      "A government can borrow, tax or print money; each choice {v} the {n}.",
      "Cheap goods from {p} pushed prices down by about {k} percent.",
      "Demand for food changes little with income, which is why {c} looks {a} here.",
      "Draw the curve, mark the average cost, and show where {c} begins.",
    ],
  },
  {
    course: "Psychology 100",
    concepts: [
      "working memory", "classical conditioning", "cognitive dissonance", "attachment", "selective attention",
      "the placebo effect", "social conformity", "sleep cycles", "long-term memory", "motivation", "perception",
      "confirmation bias", "language development", "stress hormones", "personality traits", "reinforcement",
      "implicit bias", "emotional regulation", "decision making", "group polarisation", "habit formation",
    ],
    who: ["Pavlov", "Skinner", "Piaget", "Freud", "Milgram", "Bandura", "Loftus", "Kahneman", "Bowlby", "Asch"],
    sentences: [
      "Participants were told to think aloud, and most of them ignored {c}.",
      "A survey of {k} students showed that {c} feels stronger than it is.",
      "The brain uses a lot of energy, and {c} is one way to save some.",
      "Children learn {c} by watching other people and copying what works.",
      "The experiment was repeated in {y} with a larger sample and a {a} result.",
      "Being confident is not the same as being right, and {c} shows why.",
    ],
  },
  {
    course: "Chemistry 111",
    concepts: [
      "hydrogen bonding", "reaction rates", "electron configuration", "ionic compounds", "acid strength", "equilibrium",
      "covalent bonds", "enthalpy", "gas pressure", "molar mass", "oxidation states", "buffers", "catalysts",
      "activation energy", "polar molecules", "solubility", "entropy", "periodic trends", "limiting reagents",
      "lattice energy", "redox reactions", "carbon chemistry", "orbital shapes",
    ],
    who: ["Lavoisier", "Dalton", "Mendeleev", "Curie", "Pauling", "Avogadro", "Boyle", "Bohr", "Lewis", "Haber"],
    sentences: [
      "Electrons move toward the more attractive atom, and {c} follows from that.",
      "Heat the water slowly and record the mass of carbon dioxide released.",
      "A hydrogen ion is just a proton, so {c} is really about where protons go.",
      "Oxygen pulls electrons strongly, which is why {c} looks different in water.",
      "Lab on Friday: measure {c} with {k} millilitres of acid and check for error.",
      "Breaking bonds costs energy and making bonds releases it.",
    ],
  },
  {
    course: "Biology 205",
    concepts: [
      "gene expression", "natural selection", "membrane transport", "enzyme kinetics", "food webs", "the immune response",
      "protein folding", "muscle contraction", "population genetics", "nerve signalling", "blood sugar", "cell signalling",
      "genetic drift", "homeostasis", "kidney function", "species interactions", "carbon cycling", "stem cells",
      "bacterial growth", "hormone receptors", "oxygen transport", "ribosomes", "cell walls",
    ],
    who: ["Darwin", "Mendel", "Franklin", "Pasteur", "Wallace", "Hodgkin", "McClintock", "Margulis", "Hooke", "Jenner"],
    sentences: [
      "The cell spends ATP on {c}, even when food is scarce.",
      "Glucose enters through the membrane, and {c} decides how fast.",
      "Mitochondria are found in most cells, but their number depends on {c}.",
      "Oxygen binds in the lungs and is released where {c} needs it.",
      "A mutation in the DNA can change {c} without changing the {n}.",
      "Native species lose ground when a new disease reaches the {n}.",
    ],
  },
  {
    course: "Statistics 310",
    concepts: [
      "linear regression", "random assignment", "residual plots", "conditional probability", "the binomial distribution",
      "sampling bias", "confidence intervals", "hypothesis testing", "statistical power", "outliers", "correlation",
      "bootstrap samples", "stratified sampling", "the normal curve", "standard deviation", "expected value",
      "multiple comparisons", "measurement error", "missing data", "variance components", "prior distributions",
    ],
    who: ["Fisher", "Neyman", "Tukey", "Bayes", "Gosset", "Pearson", "Box", "Cox", "Efron", "Rao"],
    sentences: [
      "Take a sample of {k}, find the mean, and check {c} before you say anything about the population.",
      "The standard error shrinks as the sample grows, but {c} does not go away.",
      "A statistic that ignores {c} can be precise and still wrong.",
      "Survey answers are skewed, so plot the distribution before you use {c}.",
      "Report the interval and the sample size, and say how {c} was handled.",
      "Calculate the average for each group and compare it with {c}.",
    ],
  },
  {
    course: "Computer Science 121",
    concepts: [
      "binary search", "hash tables", "recursion", "linked lists", "sorting algorithms", "dynamic programming",
      "graph traversal", "memory allocation", "object design", "unit testing", "time complexity", "type systems",
      "file input", "event loops", "stack frames", "version control", "caching", "string parsing", "pointers",
      "priority queues", "concurrency", "exception handling",
    ],
    who: ["Turing", "Hopper", "Dijkstra", "Knuth", "Lovelace", "Hoare", "Liskov", "Ritchie", "Lamport", "Backus"],
    sentences: [
      "Split the list in half, solve each half, and use {c} to join the results.",
      "The machine does what you wrote, not what you meant, and {c} makes that obvious.",
      "Run the test {k} times and record the average, because {c} is noisy.",
      "A function should do one thing; {c} belongs somewhere else.",
      "The size of the input {v} the running time, so measure {c} on large files.",
      "Check for the empty case first, then let {c} do the work.",
    ],
  },
  {
    course: "English 131",
    concepts: [
      "the unreliable narrator", "free verse", "dramatic irony", "the sonnet form", "metaphor", "narrative voice",
      "the gothic novel", "satire", "close reading", "stream of consciousness", "tragedy", "allegory", "the epic hero",
      "pastoral poetry", "the thesis statement", "revision", "paragraph structure", "symbolism", "slave narratives",
      "modernism", "translation",
    ],
    who: ["Shakespeare", "Woolf", "Morrison", "Dickens", "Austen", "Achebe", "Dickinson", "Baldwin", "Shelley", "Orwell"],
    sentences: [
      "The printed book of {y} dropped a chapter, and {c} suffers for it.",
      "The narrator complains about church, money and family, but {c} hides the real cause.",
      "Readers in {p} bought cheap copies and argued about {c} in coffeehouses.",
      "{w} wrote {k} drafts, and {c} only appears in the last one.",
      "Quote one line, then explain how {c} {v} the meaning of the whole.",
      "The king in the play fears people who think for themselves.",
    ],
  },
  {
    course: "Geology 101",
    concepts: [
      "plate tectonics", "the rock cycle", "volcanic eruptions", "sediment transport", "glacial erosion", "seismic waves",
      "groundwater flow", "mineral hardness", "metamorphic grade", "coastal erosion", "ocean circulation", "fossil records",
      "mountain building", "soil formation", "radiometric dating", "river deltas", "coal seams", "mass extinction",
      "the magnetic field", "crater counts", "hot springs",
    ],
    who: ["Hutton", "Lyell", "Wegener", "Tharp", "Mohs", "Steno", "Richter", "Agassiz", "Holmes", "Anning"],
    sentences: [
      "Steam and gas build up until {c} breaks the surface.",
      "The Earth moves around the sun, and small changes in that orbit affect {c}.",
      "Coal, silver and iron are found together where {c} was active.",
      "Drill {k} metres down and the pressure {v} the {n}.",
      "Rocks from {p} and {p} match, which is strong evidence for {c}.",
      "Things fall downhill, and water carries them the rest of the way: that is {c} in one line.",
    ],
  },
];

/** Small seeded generator (mulberry32), so output does not depend on the Node version. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function generateFiller(seed = FILLER_SEED): FillerFile[] {
  const random = mulberry32(seed);
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  /** Favours the front of the list (density falls off with rank). */
  const pick = (list: readonly string[]) => list[Math.floor(list.length * random() ** 1.8)]!;
  const even = (list: readonly string[]) => list[Math.floor(list.length * random())]!;

  function sentence(subject: Subject): string {
    const template = random() < 0.35 ? even(subject.sentences) : even(GENERIC);
    const filled = template.replace(/\{(\w)\}/g, (_, slot: string) => {
      switch (slot) {
        case "c": return pick(subject.concepts);
        case "w": return pick(subject.who);
        case "n": return pick(NOUNS);
        case "a": return pick(ADJECTIVES);
        case "v": return pick(VERBS);
        case "p": return pick(PLACES);
        case "y": return String(int(1400, 1999));
        case "k": return String(int(2, 98));
        default: throw new Error(`filler: unknown slot {${slot}}`);
      }
    });
    return capitalise(filled);
  }

  const files: FillerFile[] = [];
  for (const subject of SUBJECTS) {
    for (let f = 0; f < FILES_PER_COURSE; f++) {
      const weekLabel = `Week ${(f % 15) + 1}`;
      const title = `${weekLabel}: ${capitalise(even(subject.concepts))}`;
      const pages: string[] = [];
      for (let p = 1; p <= PAGES_PER_FILE; p++) {
        // Same page furniture as the seed PDFs: course and title on top, page count at the bottom.
        const parts = [`${subject.course} - ${title}`, capitalise(pick(subject.concepts))];
        for (let s = int(MIN_SENTENCES, MAX_SENTENCES); s > 0; s--) parts.push(sentence(subject));
        parts.push(`Page ${p} of ${PAGES_PER_FILE}`);
        pages.push(parts.join(" "));
      }
      files.push({ course: subject.course, title, weekLabel, pages });
    }
  }
  return files;
}
