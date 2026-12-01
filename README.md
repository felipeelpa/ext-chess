# Ext Chess — Analisador de Xadrez Pro

Extensão de navegador (MV3) para o **Chess.com**: lê o tabuleiro da página,
roda o Stockfish ali mesmo e desenha as setas dos melhores lances. Só mostra:
não joga, não clica e não mexe nas peças.

> Uso pessoal. Assistência de motor em partida valendo rating é proibida pelos
> termos do Chess.com.

---

## Instalar no navegador

1. Abra `edge://extensions` (ou `chrome://extensions`)
2. Ligue **Modo de desenvolvedor**
3. **Carregar descompactada** → selecione a pasta `src`

Não há build: o que está em `src/` é a extensão.

## Ferramentas necessárias

**Nenhuma ferramenta portátil.** O que a extensão precisa já vem dentro dela:
o motor é o `src/stockfish.js` (WASM, 1,5 MB, versionado aqui), e o resto é
HTML, CSS e JS puros.

| Ferramenta | Para quê | Onde |
|---|---|---|
| **Node.js** (18+) | rodar os testes em `ferramentas/teste` | <https://nodejs.org> — instalado na máquina, não portátil |
| **jsdom** | única dependência npm, usada pelos testes | `cd ferramentas/teste && npm install` |
| **Python 3 + TensorFlow** | *opcional*, só para o `chessboard-recognizer` em `original/` | não é usado pela extensão |

## Como está organizado

```
Ext Chess/
├── src/                      # A EXTENSÃO
│   ├── manifest.json          # MV3, versão 12.1.0
│   ├── content.js             # o cérebro: lê o tabuleiro, fala com o motor,
│   │                          # desenha as setas e a barra de avaliação
│   ├── chess-lite.js          # regras do xadrez (lances legais, xeque, FEN)
│   ├── stockfish.js           # o motor, em WASM
│   ├── livro/                 # livro de aberturas por tipo de partida e rating
│   ├── content.css            # o painel e as setas
│   └── popup.html/.js/.css    # o popup da barra
├── ferramentas/teste/        # testes, todos em Node puro (jsdom/vm)
│   ├── integ.js               # integração: carrega o content.js de verdade
│   ├── fen.js                 # leitura do tabuleiro → FEN, inclusive roque
│   ├── chess.js               # as regras do chess-lite
│   ├── persist.js             # o painel lembra o que foi configurado
│   └── build_visual.js        # gera visual.html com tabuleiro falso, para
│                              # conferir a aparência no navegador
└── original/                 # de onde isto saiu
    ├── (extensão base, antes das mudanças)
    └── chessboard-recognizer/ # reconhecimento de tabuleiro por imagem (CNN),
                               # de Linmiao Xu, MIT — referência, não é usado
```

## Rodar os testes

```bash
cd ferramentas/teste
npm install
node integ.js ../../src
node fen.js ../../src/content.js
node i18n.js ../../src
node persist.js ../../src
node chess.js ../../src
```

Cada um imprime `OK`/`FAIL` por caso e não precisa de navegador: o `content.js`
é carregado de verdade dentro de um DOM simulado (jsdom) ou de um contexto
`vm` com um tabuleiro falso.

Para olhar o painel sem abrir o Chess.com:

```bash
node build_visual.js ../../src    # gera visual.html
```

## Como funciona

1. **Ler o tabuleiro** — `content.js` observa os elementos de peça da página e
   monta a posição. `positionToFEN` cuida do que o DOM não diz: de quem é a
   vez, direitos de roque, se o tabuleiro está invertido.
2. **Perguntar ao motor** — o Stockfish roda em WASM com MultiPV, para haver
   mais de um candidato e não só o lance perfeito.
3. **Classificar os lances** — `planCandidates` separa os candidatos do motor em
   verde (melhor), laranja (intermediário) e vermelho (ruim). Nas aberturas,
   `bookTop3` troca isso pelos 3 lances mais jogados no Chess.com para aquele
   rating e tipo de partida (`src/livro/`).
4. **Desenhar** — setas no tabuleiro, barra de avaliação e marcação das peças
   atacadas. Nada é clicado nem arrastado.

---

## Publicar e atualizar (Chrome Web Store)

O Chrome só atualiza sozinho o que vem da loja, então o fluxo é: mudar o código → subir a versão em
`src/manifest.json` → `git push` → o GitHub envia o pacote à loja → o Google aprova → o navegador de cada
usuário atualiza sozinho. Passo a passo, segredos do GitHub e cuidados: [loja/COMO-PUBLICAR.md](loja/COMO-PUBLICAR.md).

| O quê | Onde |
|---|---|
| Gerar o .zip da loja | `node ferramentas/empacotar.mjs` → `dist/` |
| Envio automático | `.github/workflows/publicar.yml` |
| Textos da loja em 7 idiomas (com o aviso de uso) | [loja/descricao.md](loja/descricao.md) |
| Política de privacidade | [loja/privacidade.md](loja/privacidade.md) |

> **Aviso de uso.** Feita para melhorar o desempenho contra **bots**, treino e análise. Usar motor contra pessoas viola os Termos de Uso e a política de jogo limpo do Chess.com. Uso por conta e
> risco do usuário; o uso indevido pode levar ao banimento da conta.
