import { isWebAddress } from "@loft/domain/webAddress";
import { parseMentionHref, withoutSign } from "@loft/domain/Mention";
import type { ElementContent } from "hast";
import { WrapTextIcon } from "lucide-react";
import { createContext, isValidElement, memo, useContext, useEffect, useState } from "react";
import type { ComponentProps, CSSProperties } from "react";
import * as PercentCode from "@loft/utils/PercentCode";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Option from "effect/Option";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import type { Components, ExtraProps } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

import { FileName, FileNamesContext, NamedInText } from "#/text/FileName.tsx";
import { fileLinked } from "@loft/utils/fileNames";
import type { allowHtml } from "#/text/html.ts";
import { withLines } from "#/text/lines.ts";
import { HostPicturesContext } from "#/text/hostPictures.ts";
import type { HostPicture, HostPictures } from "#/text/hostPictures.ts";
import { inPieces } from "#/text/pieces.ts";
import type { Numbered } from "#/text/lines.ts";
import { shownHidden } from "#/text/shownHidden.ts";
import { TextPlaceContext } from "#/text/textPlace.ts";
import { AloneContext } from "#/text/MentionChip.tsx";
import { MentionLink } from "#/text/MentionLink.tsx";
import { Highlighted } from "#/text/Highlighted.tsx";
import { textOf } from "#/base/nodeText.ts";
import { CopyButton } from "#/base/parts.tsx";
import { Button } from "#/base/button.tsx";
import { ScrollArea } from "#/base/scroll-area.tsx";
import { LooseMedia, MediaButton, Video } from "#/media/Media.tsx";
import type { Media } from "#/media/Media.tsx";
import { useMode } from "#/page/appearance.ts";
import type { Toggles } from "#/page/kept.ts";
import { pictureNamed } from "#/page/pictures.ts";
import { cn } from "#/base/utils.ts";
import { Tip } from "#/base/Tip.tsx";
import { isBare, pressLink, TextLink } from "#/text/TextLink.tsx";
import { asWritten, partsOf } from "@loft/utils/unfinishedMarkdown";
import { COMES } from "#/text/pace.ts";
import { useWords } from "#/text/usePaced.ts";

// Its styles are in `prose.css`.

/** The blocks of code whose lines are wrapped, by where they begin in the text: that stays as more is written. */
const WrapsContext = createContext<Toggles>({ has: () => false, toggle: () => undefined });
/** Where in the text the part begins that is drawn. */
const StartContext = createContext(0);

function CodeBlock({
  start,
  code,
  language,
  title,
  ...numbered
}: Numbered & {
  readonly start: number;
  readonly code: string;
  readonly language: string;
  readonly title: string | undefined;
}) {
  const wraps = useContext(WrapsContext);
  const id = String(useContext(StartContext) + start);
  const wrapped = wraps.has(id);
  return (
    <div
      {...numbered}
      dir="ltr"
      className="prose-code my-[0.65rem] overflow-hidden rounded-lg bg-code text-start leading-snug"
      data-language={language}
      data-wrap={wrapped}
    >
      <div
        data-find="off"
        className="flex text-muted-foreground items-center justify-between gap-2 pt-1.5 pr-1.5 pb-0 pl-3 select-none"
      >
        <span className="truncate font-mono text-2xs">{title ?? language}</span>
        <span className="flex items-center gap-0.5">
          <Button
            size="icon-xs"
            variant={wrapped ? "secondary" : "ghost-muted"}
            aria-pressed={wrapped}
            aria-label={wrapped ? "Disable line wrap" : "Wrap lines"}
            onClick={() => {
              wraps.toggle(id);
            }}
          >
            <WrapTextIcon className="size-3" />
          </Button>
          <CopyButton text={code} label="Copy code" size="icon-xs" />
        </span>
      </div>
      <pre>
        <code>
          <Highlighted code={code} language={language} />
        </code>
      </pre>
    </div>
  );
}

/** Links to things of Loft stay as they are; the rest goes as the library has it. */
const keepMentions = (url: string) => (parseMentionHref(url) === undefined ? defaultUrlTransform(url) : url);

// All of a part is read again as more of it is written. The React Compiler passes over functions that have no name of a
// component. These do, so what is in them is drawn again only where the words are others.

interface LinkedProps extends ComponentProps<"a"> {
  /** What HTML calls a place in a text, as an `id` does. */
  readonly name?: string;
}

/** A link, or only a name for its place in the text of a file, which other links lead to. */
function Linked({ id, name, ...link }: LinkedProps) {
  const isInFile = useContext(TextPlaceContext) !== undefined;
  const names = isInFile ? new Set([id, name].filter((one) => one !== undefined)) : [];
  return (
    <>
      {[...names].map((one) => (
        <span key={one} id={one} />
      ))}
      {isInFile && link.href === undefined ? link.children : <Leading {...link} />}
    </>
  );
}

/** Whether what is drawn is in a link, which a press on a picture follows. */
const InLinkContext = createContext(false);

function Leading({ href = "", title, "aria-label": label, children }: ComponentProps<"a">) {
  const place = useContext(TextPlaceContext);
  const video = useContext(HostPicturesContext)?.video(href);
  if (video !== undefined && isBare(textOf(children), href)) {
    return <FromHost picture={video} alt="" />;
  }
  const mention = parseMentionHref(href);
  const file = mention === undefined ? fileLinked(href) : undefined;
  const within = <InLinkContext value>{children}</InLinkContext>;
  if (file !== undefined) {
    return <FileName file={place?.linked(file) ?? file}>{within}</FileName>;
  }
  if (place !== undefined && href.startsWith("#")) {
    return (
      <a
        href={href}
        aria-label={label}
        onClick={(event) => {
          pressLink(event, () => {
            place.goTo(Option.getOrElse(PercentCode.decode(href.slice(1)), () => href.slice(1)));
          });
        }}
      >
        {within}
      </a>
    );
  }
  return mention === undefined ? (
    <TextLink address={href} text={textOf(children)} title={title}>
      {within}
    </TextLink>
  ) : (
    <MentionLink mention={{ ...mention, label: withoutSign(textOf(children)) }} />
  );
}

interface PictureProps extends ComponentProps<"img"> {
  /** Of one in HTML: beside the text, or how high in its line. */
  readonly align?: string | undefined;
}

const lengthOf = (value: string | number | undefined): string | undefined =>
  value === undefined
    ? undefined
    : String(value).endsWith("%")
      ? String(value)
      : `${Number.parseFloat(String(value))}px`;

/** The size that somebody wrote for a picture. One that has less room keeps its shape. */
function styleOf({
  width,
  height,
  align,
}: Pick<PictureProps, "width" | "height" | "align">): CSSProperties | undefined {
  if (width === undefined && height === undefined && align === undefined) {
    return undefined;
  }
  const [wide, high] = [lengthOf(width), lengthOf(height)];
  const isBoth = wide?.endsWith("px") === true && high?.endsWith("px") === true;
  return {
    width: wide,
    ...(isBoth
      ? { aspectRatio: `${Number.parseFloat(wide)} / ${Number.parseFloat(high)}` }
      : { height: high, objectFit: "contain" }),
    ...(align === "left" || align === "right"
      ? { float: align }
      : align === "top" || align === "middle" || align === "bottom"
        ? { verticalAlign: align }
        : {}),
  };
}

/** The address of a picture on the web, if it is asked for: one of Loft itself, or with TLS. */
function pictureOnWeb(src: string): URL | undefined {
  // Nothing is no address, though a browser takes it for that of the page.
  const address = src === "" ? null : URL.parse(src, window.location.href);
  return address !== null && (address.protocol === "https:" || address.origin === window.location.origin)
    ? address
    : undefined;
}

/** What it is called as a file, once it is saved. */
const nameIn = ({ pathname }: URL): string => {
  const name = PosixPath.name(pathname);
  return Option.getOrElse(PercentCode.decode(name), () => name) || "image";
};

/** Opens it in the browser, in a tab beside that of Loft. */
const openOnWeb = (address: string) => () => {
  window.open(address, "_blank", "noopener,noreferrer");
};

interface ToPressProps extends ComponentProps<"img">, Pick<PictureProps, "align"> {
  readonly media: Omit<Media, "id" | "kind">;
}

/** A picture that opens in the viewer, unless it is in a link, which a press follows. */
function ToPress({ media, alt = "", title, align, width, height, ...image }: ToPressProps) {
  const isInLink = useContext(InLinkContext);
  const onSource = useContext(SourceContext);
  const { url, name } = media;
  // A part of the text's width, which only the button knows that it is in.
  const part = !isInLink && String(width ?? "").endsWith("%") ? String(width) : undefined;
  const shown = (
    <img
      {...image}
      src={url}
      alt={alt}
      {...pictureNamed(name)}
      loading="lazy"
      style={styleOf({
        width: part === undefined ? width : "100%",
        height,
        ...(isInLink || onSource !== undefined ? { align } : {}),
      })}
      onLoad={({ currentTarget }) => {
        onSource?.({ url: currentTarget.currentSrc, name });
      }}
    />
  );
  return isInLink || onSource !== undefined ? (
    <Tip says={title}>{shown}</Tip>
  ) : (
    <Tip says={title}>
      <MediaButton
        media={{ id: url, kind: "picture", says: alt === "" ? undefined : alt, ...media }}
        aria-label={`Open ${alt === "" ? name : alt}`}
        style={{ width: part, ...styleOf({ align }) }}
        className={PRESSED}
      >
        {shown}
      </MediaButton>
    </Tip>
  );
}

const PRESSED = "max-w-full cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-ring";

interface Source {
  readonly url: string;
  readonly name: string;
}
/** For a picture of which there are several to choose from: it tells which one the browser has taken. */
const SourceContext = createContext<((source: Source) => void) | undefined>(undefined);

/** The browser chooses only among what is right in it, so all of it is pressed, and not the picture alone. */
function SeveralPictures({ children }: ComponentProps<"picture">) {
  const isInLink = useContext(InLinkContext);
  const [source, setSource] = useState<Source>();
  const shown = (
    <SourceContext value={setSource}>
      <picture>{children}</picture>
    </SourceContext>
  );
  const { url, name } = source ?? { url: "", name: "image" };
  return isInLink ? (
    shown
  ) : (
    <MediaButton
      disabled={source === undefined}
      media={{ id: url, kind: "picture", url, name, openTab: openOnWeb(url) }}
      aria-label={`Open ${name}`}
      className={PRESSED}
    >
      {shown}
    </MediaButton>
  );
}

interface FromHostProps extends Pick<PictureProps, "alt" | "title" | "align"> {
  readonly picture: HostPicture;
}

/** One that only the service has that the text is from. If it can't be shown, a link leads there. */
function FromHost({ picture, alt = "", title, align }: FromHostProps) {
  const pictures = useContext(HostPicturesContext);
  const isInLink = useContext(InLinkContext);
  const [broken, setBroken] = useState<string>();
  const { url, name, page, isVideo, width, height } = picture;
  if (broken === url) {
    const words = alt === "" ? name : alt;
    return isInLink ? (
      words
    ) : (
      <TextLink address={page} text={words}>
        {words}
      </TextLink>
    );
  }
  const onError = () => {
    setBroken(url);
  };
  if (isVideo) {
    return (
      <Video
        media={{ id: url, kind: "video", url, name, says: alt === "" ? undefined : alt }}
        className="aspect-video w-full max-w-160 rounded-lg"
        onError={onError}
      />
    );
  }
  return (
    <ToPress
      media={{
        url,
        name,
        openTab: () => {
          pictures?.openTab(picture);
        },
      }}
      alt={alt}
      title={title}
      align={align}
      width={width}
      height={height}
      onError={onError}
    />
  );
}

/** One beside the file that the text is in is asked for there. */
function Picture({ src = "", alt = "", title, ...size }: PictureProps) {
  const place = useContext(TextPlaceContext);
  const hosted = useContext(HostPicturesContext);
  const names = useContext(FileNamesContext);
  /** The address of one beside the file that could not be shown: another one in its place may be. */
  const [broken, setBroken] = useState<string>();
  const file = place === undefined ? undefined : fileLinked(src);
  if (file !== undefined) {
    const beside = place?.picture(file.name);
    if (beside === undefined || beside === broken) {
      return <FileName file={place?.linked(file) ?? file}>{alt === "" ? file.name : alt}</FileName>;
    }
    return (
      <ToPress
        media={{
          url: beside,
          name: PosixPath.name(file.name),
          openTab:
            names === undefined
              ? undefined
              : () => {
                  names.open(place?.linked(file) ?? file);
                },
        }}
        alt={alt}
        title={title}
        {...size}
        onError={() => {
          setBroken(beside);
        }}
      />
    );
  }
  const ofHost = hosted?.picture(src);
  if (ofHost !== undefined) {
    return <FromHost picture={ofHost} alt={alt} title={title} align={size.align} />;
  }
  const address = pictureOnWeb(src);
  return address === undefined ? (
    alt
  ) : (
    <ToPress
      media={{ url: address.href, name: nameIn(address), openTab: openOnWeb(address.href) }}
      alt={alt}
      title={title}
      {...size}
      // No other server is told where its picture is shown.
      referrerPolicy={address.origin === window.location.origin ? undefined : "no-referrer"}
    />
  );
}

const SCHEME = /^\(prefers-color-scheme:\s*(?<scheme>dark|light)\)$/;

/** Another picture for the same place: by the app's own light or dark, and not by that of the system. */
function OtherPicture({ srcSet = "", media }: ComponentProps<"source">) {
  const place = useContext(TextPlaceContext);
  const mode = useMode();
  // The first of several, which is enough for any screen.
  const [src = ""] = srcSet.trim().split(/,?\s/);
  const file = fileLinked(src);
  const scheme = SCHEME.exec(media?.trim() ?? "")?.groups?.["scheme"];
  const isForNow = scheme === undefined || scheme === mode;
  const address = file === undefined ? pictureOnWeb(src)?.href : place?.picture(file.name);
  return address === undefined || !isForNow ? null : (
    <source srcSet={address} media={scheme === undefined ? media : undefined} />
  );
}

// One in a block has the block's language, or ends with a line.
const Code = ({ className, children }: ComponentProps<"code">) =>
  className === undefined && typeof children === "string" && !children.includes("\n") ? (
    <code>
      <NamedInText text={children} />
    </code>
  ) : (
    <code className={className}>{children}</code>
  );

function Preformatted({ node, children, "data-anchor": line }: ComponentProps<"pre"> & ExtraProps & Numbered) {
  const [first, ...more] = node?.children ?? [];
  // In HTML there may be anything.
  if (
    !isValidElement<ComponentProps<"code">>(children) ||
    more.length > 0 ||
    first?.type !== "element" ||
    first.tagName !== "code"
  ) {
    return <pre data-anchor={line}>{children}</pre>;
  }
  const { className, children: code } = children.props;
  // A fence may name a file after its language: ```ts:src/main.ts
  const [language = "text", title] = (className?.replace("language-", "") ?? "text").split(":");
  return (
    <CodeBlock
      data-anchor={line}
      start={node?.position?.start.offset ?? 0}
      code={textOf(code).replace(/\n$/, "")}
      language={language}
      title={title}
    />
  );
}

const Table = ({ children, "data-anchor": line }: ComponentProps<"table"> & Numbered) => (
  <div data-anchor={line} className="prose-table">
    <ScrollArea radius="none" chainVerticalScroll scrollFade className="w-full max-w-full">
      <table>{children}</table>
    </ScrollArea>
  </div>
);

const isToWords = (node: ElementContent): boolean =>
  node.type === "element" &&
  node.tagName === "a" &&
  typeof node.properties["href"] === "string" &&
  node.properties["href"].startsWith("loft:message/");

/** One that has only what was said elsewhere is no line of the text, but that as it was said. */
function Paragraph({ node, children, "data-anchor": line }: ComponentProps<"p"> & ExtraProps & Numbered) {
  const inside = (node?.children ?? []).filter((child) => child.type !== "text" || child.value.trim() !== "");
  return inside.length > 0 && inside.every(isToWords) ? (
    <div data-anchor={line} className="my-3 grid gap-3">
      <AloneContext value>{children}</AloneContext>
    </div>
  ) : (
    <p data-anchor={line}>{children}</p>
  );
}

const components: Components = {
  a: Linked,
  code: Code,
  img: Picture,
  p: Paragraph,
  picture: SeveralPictures,
  pre: Preformatted,
  source: OtherPicture,
  table: Table,
};

/** A release is from outside Loft: don't resolve mentions or fetch pictures on its behalf. */
const externalComponents: Components = {
  pre: Preformatted,
  table: Table,
  a: ({ href, children, title }) =>
    href !== undefined && isWebAddress(href) ? (
      <Tip says={title}>
        <a href={href} target="_blank" rel="noreferrer">
          {children}
        </a>
      </Tip>
    ) : (
      children
    ),
  img: ({ alt }) => alt,
  source: () => null,
};

const Bare = ({ children }: Pick<ComponentProps<"p">, "children">) => children;
/** What a line may be written as, without the block. */
const lineComponents: Components = {
  ...components,
  p: Bare,
  h1: Bare,
  h2: Bare,
  h3: Bare,
  h4: Bare,
  h5: Bare,
  h6: Bare,
};

interface ParsedProps extends Pick<
  MarkdownProps,
  "text" | "firstLine" | "html" | "isLine" | "showsHidden" | "externalOnly"
> {
  readonly lineBreaks: boolean;
  /** Whether more of it may come. */
  readonly grows?: boolean;
  /** From where on it comes just now. */
  readonly fresh?: number | undefined;
}

/** Parsed again only when the text is another one, and not each time something around it changes. */
const Parsed = memo(function Parsed({
  text,
  lineBreaks,
  firstLine,
  html,
  isLine = false,
  showsHidden = false,
  externalOnly = false,
  grows = false,
  fresh,
}: ParsedProps) {
  return (
    <ReactMarkdown
      remarkPlugins={lineBreaks ? [remarkGfm, remarkBreaks] : [remarkGfm]}
      rehypePlugins={[
        ...(html === undefined ? [] : [html]),
        ...(showsHidden ? [shownHidden] : []),
        ...(grows ? [[inPieces, { fresh }] satisfies [typeof inPieces, object]] : []),
        ...(firstLine === undefined ? [] : [[withLines, firstLine] satisfies [typeof withLines, number]]),
      ]}
      components={externalOnly ? externalComponents : isLine ? lineComponents : components}
      urlTransform={keepMentions}
    >
      {text}
    </ReactMarkdown>
  );
});

/**
 * What is written while somebody looks: evenly, and only what will stay as it is. What is finished of it is not read
 * again, also when all of it is here, so nothing is drawn anew then.
 */
function Written({
  text,
  streaming,
  isBrokenOff,
  lineBreaks,
  comes,
}: Required<Pick<MarkdownProps, "text" | "streaming" | "isBrokenOff" | "lineBreaks">> & { readonly comes: Streaming }) {
  const { shown, fresh } = useWords(text, streaming === "written");
  const parts = partsOf(shown);
  return parts.map((part, index) => (
    <StartContext key={part.start} value={part.start}>
      <Parsed
        text={(streaming !== false || isBrokenOff) && index === parts.length - 1 ? asWritten(part.text) : part.text}
        lineBreaks={lineBreaks}
        // Also once it is finished, or all of it would be drawn anew then.
        grows
        fresh={
          comes === "written" && fresh < part.start + part.text.length ? Math.max(0, fresh - part.start) : undefined
        }
      />
    </StartContext>
  ));
}

/** How more of a text comes: word by word, or a paragraph at a time. */
export type Streaming = "written" | "paragraphs" | false;
/** What comes last is on its way for a while after nothing more does. */
const LINGERS = 1.5 * COMES;
function useLingering(streaming: Streaming): Streaming {
  const [last, setLast] = useState(streaming);
  if (streaming !== false && streaming !== last) {
    setLast(streaming);
  }
  useEffect(() => {
    if (streaming !== false || last === false) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setLast(false);
    }, LINGERS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [streaming, last]);
  return streaming === false ? last : streaming;
}

interface MarkdownProps {
  readonly text: string;
  readonly className?: string | undefined;
  readonly streaming?: Streaming;
  /** Nothing more comes, though it is not finished: what is open at its end, such as bold words, is closed. */
  readonly isBrokenOff?: boolean;
  /** Keeps line breaks as they were typed. */
  readonly lineBreaks?: boolean;
  /** For the text of a file: the line in it that this begins with. Its blocks say then in which line each is. */
  readonly firstLine?: number | undefined;
  /** Lets some HTML through: `allowHtml`, which is large. Without it, all of it is shown as it is written. */
  readonly html?: typeof allowHtml | undefined;
  /** For a text from a service that shows its pictures only to who is signed in there. */
  readonly pictures?: HostPictures | undefined;
  /** It is one paragraph or heading, and stands as a line in what is around it, such as a title. */
  readonly isLine?: boolean;
  /** Has a sign in the place of each character that nobody sees, for a text that somebody decides by. */
  readonly showsHidden?: boolean;
  /** Only web links, without embedded pictures or mentions. */
  readonly externalOnly?: boolean;
  /** Whether this text is part of a tool call's answer, for citing and find-in-thread. */
  readonly isAnswer?: boolean;
  readonly wraps: Toggles;
}

export function Markdown({
  text,
  className,
  streaming = false,
  isBrokenOff = false,
  lineBreaks = false,
  firstLine,
  html,
  pictures,
  isLine = false,
  showsHidden = false,
  externalOnly = false,
  isAnswer = false,
  wraps,
}: MarkdownProps) {
  const [isWritten] = useState(streaming !== false || isBrokenOff);
  const comes = useLingering(streaming);
  const Around = isLine ? "span" : "div";
  return (
    <Around
      className={cn(
        "prose w-full min-w-0 [overflow-wrap:anywhere] text-foreground [word-break:break-word]",
        isLine && "prose-line block",
        isWritten && "prose-written",
        className,
      )}
      data-comes={comes === false ? undefined : comes}
      // Read out once it is all there, and not each word again.
      aria-busy={streaming !== false || undefined}
      // Its paragraphs tell where somebody was in a long text.
      data-anchor-parts=""
      data-find=""
      data-answer={isAnswer ? "" : undefined}
    >
      <WrapsContext value={wraps}>
        <HostPicturesContext value={pictures}>
          <LooseMedia>
            {isWritten && !externalOnly ? (
              <Written
                text={text}
                streaming={streaming}
                isBrokenOff={isBrokenOff}
                lineBreaks={lineBreaks}
                comes={comes}
              />
            ) : (
              <Parsed
                text={text}
                lineBreaks={lineBreaks}
                firstLine={firstLine}
                html={html}
                isLine={isLine}
                showsHidden={showsHidden}
                externalOnly={externalOnly}
              />
            )}
          </LooseMedia>
        </HostPicturesContext>
      </WrapsContext>
    </Around>
  );
}
