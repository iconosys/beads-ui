import * as React from "react";

const DRAWER_QUERY = "(max-width: 63.99rem), (pointer: coarse)";

export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState(() => window.matchMedia(DRAWER_QUERY).matches);

  React.useEffect(() => {
    const mql = window.matchMedia(DRAWER_QUERY);
    const onChange = () => setIsMobile(mql.matches);
    mql.addEventListener("change", onChange);
    onChange();
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return isMobile;
}
