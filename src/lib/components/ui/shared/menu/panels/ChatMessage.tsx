import { Container, Text } from "@react-three/uikit";
import { Lexer, type Token, type Tokens } from "marked";
import { memo, useMemo } from "react";
import type { ComponentProps } from "react";
import ChatAvatar from "./ChatAvatar.tsx";

export type ChatMessageData = {
  id: number;
  text: string;
  isOwn: boolean;
};

export type ChatMessageProps = {
  text: string;
  isOwn: boolean;
};

const BUBBLE_PADDING_X = 12;

const ROW_GAP = 8;

const BUBBLE_BASE_STYLE: ComponentProps<typeof Container> = {
  maxWidth: "75%",
  flexShrink: 0,
  flexDirection: "column",
  alignItems: "flex-start",
  paddingX: BUBBLE_PADDING_X,
  paddingY: 8,
  borderRadius: 8,
};

const ROW_BASE_STYLE: ComponentProps<typeof Container> = {
  width: "100%",
  flexShrink: 0,
  flexDirection: "row",
  alignItems: "flex-start",
  gap: ROW_GAP,
};

const OWN_ROW_STYLE: ComponentProps<typeof Container> = {
  justifyContent: "flex-end",
};

const PEER_ROW_STYLE: ComponentProps<typeof Container> = {
  justifyContent: "flex-start",
};

const OWN_BUBBLE_STYLE: ComponentProps<typeof Container> = {
  backgroundColor: "#064e3b",
};

const PEER_BUBBLE_STYLE: ComponentProps<typeof Container> = {
  backgroundColor: "#1e3a5f",
};

const TEXT_STYLE: ComponentProps<typeof Text> = {
  whiteSpace: "pre-line",
  wordBreak: "break-word",
};

const CODE_TEXT_STYLE: ComponentProps<typeof Text> = {
  ...TEXT_STYLE,
  fontFamily: "monospace",
  color: "#e2e8f0",
};

const INLINE_CODE_STYLE: ComponentProps<typeof Container> = {
  backgroundColor: "rgba(15, 23, 42, 0.8)",
  borderRadius: 4,
  paddingX: 4,
};

const CODE_BLOCK_STYLE: ComponentProps<typeof Container> = {
  backgroundColor: "#0b1220",
  borderWidth: 1,
  borderColor: "#334155",
  borderRadius: 6,
  padding: 8,
  flexDirection: "column",
};

const QUOTE_STYLE: ComponentProps<typeof Container> = {
  flexDirection: "row",
  paddingLeft: 8,
  borderLeftWidth: 3,
  borderColor: "#475569",
};

const INLINE_ROW_STYLE: ComponentProps<typeof Container> = {
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "flex-start",
};

const HEADING_FONT_SIZE: Record<number, number> = {
  1: 18,
  2: 16,
  3: 15,
  4: 14,
  5: 13,
  6: 13,
};

function flattenText(tokens: Token[] | undefined): string {
  if (!tokens) return "";
  return tokens
    .map((token) => {
      const generic = token as Tokens.Generic;
      if (generic.tokens) return flattenText(generic.tokens);
      return generic.text ?? generic.raw ?? "";
    })
    .join("");
}

function InlineTokens({ tokens }: { tokens: Token[] }) {
  return (
    <>
      {tokens.map((token, index) => {
        switch (token.type) {
          case "strong":
            return (
              <Text key={index} {...TEXT_STYLE} fontWeight="bold">
                {flattenText((token as Tokens.Strong).tokens)}
              </Text>
            );
          case "em":
          case "del":
            return <InlineTokens key={index} tokens={(token as Tokens.Em).tokens} />;
          case "codespan":
            return (
              <Container key={index} {...INLINE_CODE_STYLE}>
                <Text {...CODE_TEXT_STYLE} fontSize={13}>
                  {(token as Tokens.Codespan).text}
                </Text>
              </Container>
            );
          case "link":
            return (
              <Text key={index} {...TEXT_STYLE}>
                {`${(token as Tokens.Link).text} (${(token as Tokens.Link).href})`}
              </Text>
            );
          case "br":
            return (
              <Text key={index} {...TEXT_STYLE}>
                {"\n"}
              </Text>
            );
          case "escape":
            return (
              <Text key={index} {...TEXT_STYLE}>
                {(token as Tokens.Escape).text}
              </Text>
            );
          case "text": {
            const inner = (token as Tokens.Text).tokens;
            if (inner && inner.length > 0) return <InlineTokens key={index} tokens={inner} />;
            return (
              <Text key={index} {...TEXT_STYLE}>
                {(token as Tokens.Text).text}
              </Text>
            );
          }
          default:
            return (
              <Text key={index} {...TEXT_STYLE}>
                {(token as Tokens.Generic).raw ?? ""}
              </Text>
            );
        }
      })}
    </>
  );
}

function ListBlock({ list, depth }: { list: Tokens.List; depth: number }) {
  return (
    <Container flexDirection="column" gap={2} width="100%" paddingLeft={depth > 0 ? 12 : 0}>
      {list.items.map((item, index) => {
        const marker = list.ordered ? `${Number(list.start || 1) + index}.` : "•";
        const block = item.tokens[0];
        const inline = block && "tokens" in block ? block.tokens : item.tokens;
        const nested = item.tokens.filter((t) => t.type === "list") as Tokens.List[];
        return (
          <Container key={index} flexDirection="column" gap={2} width="100%">
            <Container flexDirection="row" gap={6} width="100%">
              <Text {...TEXT_STYLE} color="#94a3b8">
                {marker}
              </Text>
              <Container {...INLINE_ROW_STYLE} flexGrow={1}>
                <InlineTokens tokens={inline ?? []} />
              </Container>
            </Container>
            {nested.map((child, nestedIndex) => (
              <ListBlock key={nestedIndex} list={child} depth={depth + 1} />
            ))}
          </Container>
        );
      })}
    </Container>
  );
}

function MarkdownBlock({ token }: { token: Token }) {
  switch (token.type) {
    case "heading": {
      const heading = token as Tokens.Heading;
      return (
        <Container {...INLINE_ROW_STYLE} width="100%">
          <Text {...TEXT_STYLE} fontWeight="bold" fontSize={HEADING_FONT_SIZE[heading.depth] ?? 14}>
            {heading.text}
          </Text>
        </Container>
      );
    }
    case "code": {
      const code = token as Tokens.Code;
      const lines = code.text.replace(/\n$/, "").split("\n");
      return (
        <Container {...CODE_BLOCK_STYLE} width="100%">
          {lines.map((line, index) => (
            <Text key={index} {...CODE_TEXT_STYLE} fontSize={12}>
              {line.length > 0 ? line : " "}
            </Text>
          ))}
        </Container>
      );
    }
    case "blockquote": {
      const quote = token as Tokens.Blockquote;
      return (
        <Container {...QUOTE_STYLE} width="100%">
          <Container flexDirection="column" flexGrow={1} gap={4}>
            <BlockTokens tokens={quote.tokens} />
          </Container>
        </Container>
      );
    }
    case "list":
      return <ListBlock list={token as Tokens.List} depth={0} />;
    case "hr":
      return <Container width="100%" height={1} backgroundColor="#334155" marginY={2} />;
    case "space":
      return null;
    case "paragraph": {
      const paragraph = token as Tokens.Paragraph;
      return (
        <Container {...INLINE_ROW_STYLE} width="100%">
          <InlineTokens tokens={paragraph.tokens} />
        </Container>
      );
    }
    case "text": {
      const text = token as Tokens.Text;
      return (
        <Container {...INLINE_ROW_STYLE} width="100%">
          {text.tokens ? (
            <InlineTokens tokens={text.tokens} />
          ) : (
            <Text {...TEXT_STYLE}>{text.text}</Text>
          )}
        </Container>
      );
    }
    default:
      return null;
  }
}

function BlockTokens({ tokens }: { tokens: Token[] }) {
  return (
    <>
      {tokens.map((token, index) => (
        <MarkdownBlock key={index} token={token} />
      ))}
    </>
  );
}

function MarkdownBody({ text }: { text: string }) {
  const tokens = useMemo(() => Lexer.lex(text), [text]);
  return (
    <Container flexDirection="column" gap={6} width="100%">
      <BlockTokens tokens={tokens} />
    </Container>
  );
}

function ChatMessageComponent({ text, isOwn }: ChatMessageProps) {
  const bubbleStyle = isOwn ? OWN_BUBBLE_STYLE : PEER_BUBBLE_STYLE;

  return (
    <Container {...ROW_BASE_STYLE} {...(isOwn ? OWN_ROW_STYLE : PEER_ROW_STYLE)}>
      {isOwn ? (
        <>
          <Container {...BUBBLE_BASE_STYLE} {...bubbleStyle}>
            <MarkdownBody text={text} />
          </Container>
          <ChatAvatar isOwn />
        </>
      ) : (
        <>
          <ChatAvatar isOwn={false} />
          <Container {...BUBBLE_BASE_STYLE} {...bubbleStyle}>
            <MarkdownBody text={text} />
          </Container>
        </>
      )}
    </Container>
  );
}

const ChatMessage = memo(ChatMessageComponent);

export default ChatMessage;
