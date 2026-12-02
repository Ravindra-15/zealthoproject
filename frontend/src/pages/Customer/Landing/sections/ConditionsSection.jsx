import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import cure1 from "../../../../../public/images/cure1.png";
import cure2 from "../../../../../public/images/cure2.png";
import cure3 from "../../../../../public/images/cure3.png";
const conditions = [
  {
    title: "Metabolic Health Diseases",
    items: ["Obesity & Overweight", "Metabolic Syndrome", "Thyroid Disorders"],
    icon: "🫀",
    image: cure1,
  },
  {
    title: "Ladies Diseases",
    items: ["PCOD & PCOS", "Hormonal Imbalance", "Postnatal Recovery"],
    icon: "👩‍⚕️",
    image: cure2,
  },
  {
    title: "Diabetes Care Diseases",
    items: ["Type 2 Diabetes", "Pre-Diabetes", "Insulin Resistance"],
    icon: "💊",
    image: cure3,
  }
];

const ConditionCard = ({ c, highlight }) => (
  <div
    className={`h-full rounded-2xl overflow-hidden border shadow-[0_1px_3px_rgba(16,24,40,0.04)] transition-all duration-300 bg-white ${
      highlight ? "border-orange-300 xl:scale-105" : "border-gray-100"
    }`}
  >
    <img src={c.image} alt={c.title} className="w-full aspect-[16/9] object-cover grayscale" />
    <div className="p-5 text-left">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-orange-500 text-xl">{c.icon}</span>
        <h3 className="font-semibold text-gray-800 text-sm">{c.title}</h3>
      </div>
      <ul className="text-gray-500 text-sm space-y-1">
        {c.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  </div>
);

const isDesktop = () => typeof window !== "undefined" && window.matchMedia("(min-width: 1280px)").matches;

export default function ConditionsSection() {
  const [active, setActive] = useState(1);
  const rowRef = useRef(null);

  // phones / tablets: the arrows scroll the swipeable row one card at a time
  const scrollRow = (dir) => {
    const row = rowRef.current;
    if (!row) return;
    const card = row.querySelector("[data-card]");
    const step = card ? card.offsetWidth + 16 : row.clientWidth * 0.85;
    const atEnd = row.scrollLeft + row.clientWidth >= row.scrollWidth - 4;
    const atStart = row.scrollLeft <= 4;
    if (dir > 0 && atEnd) row.scrollTo({ left: 0, behavior: "smooth" });
    else if (dir < 0 && atStart) row.scrollTo({ left: row.scrollWidth, behavior: "smooth" });
    else row.scrollBy({ left: dir * step, behavior: "smooth" });
  };

  const prev = () => (isDesktop() ? setActive((p) => (p === 0 ? conditions.length - 1 : p - 1)) : scrollRow(-1));
  const next = () => (isDesktop() ? setActive((p) => (p === conditions.length - 1 ? 0 : p + 1)) : scrollRow(1));

  const visible = [
    conditions[(active - 1 + conditions.length) % conditions.length],
    conditions[active],
    conditions[(active + 1) % conditions.length],
  ];

  return (
    <section className="py-6 lg:py-8 bg-white">
      <div className="max-w-[1500px] mx-auto px-5 sm:px-8 lg:px-12 text-center">
        <h2 className="text-3xl sm:text-4xl font-bold text-gray-800 mb-2">
          What we <span className="text-orange-500">cure !</span>
        </h2>
       <p className="text-gray-500 mb-8 max-w-xl mx-auto">
          From metabolic health to postnatal recovery, we provide the data-driven pathways to help
          you reclaim your wellness
        </p>

        {/* phones / tablets: swipe left and right */}
        <div
          ref={rowRef}
          className="xl:hidden flex gap-4 overflow-x-auto snap-x snap-mandatory -mx-5 sm:-mx-8 px-5 sm:px-8 pb-3 mb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {conditions.map((c) => (
            <div key={c.title} data-card className="snap-center shrink-0 w-[82%] sm:w-[55%] md:w-[42%]">
              <ConditionCard c={c} />
            </div>
          ))}
        </div>

        {/* desktop: three cards, the middle one highlighted */}
        <div className="hidden xl:grid grid-cols-3 gap-6 mb-6">
          {visible.map((c, i) => (
            <ConditionCard key={i} c={c} highlight={i === 1} />
          ))}
        </div>

        <div className="flex justify-center gap-3">
          <button
            onClick={prev}
            aria-label="Previous"
            className="w-9 h-9 rounded-full border border-gray-200 flex items-center justify-center hover:border-teal-700 hover:text-teal-700 transition-colors"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            onClick={next}
            aria-label="Next"
            className="w-9 h-9 rounded-full border border-gray-200 flex items-center justify-center hover:border-teal-700 hover:text-teal-700 transition-colors"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
    </section>
  );
}