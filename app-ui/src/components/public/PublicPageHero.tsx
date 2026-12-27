import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";

export function PublicPageHero({ titleId, title, description }: {
  titleId: string;
  title: ReactNode;
  description: ReactNode;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <section className="peas-page-hero" aria-labelledby={titleId}>
      <motion.div initial={reduceMotion ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}>
        <h1 id={titleId}>{title}</h1>
        <p>{description}</p>
      </motion.div>
    </section>
  );
}
