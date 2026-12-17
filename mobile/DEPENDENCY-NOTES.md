# Notas de dependências (2026-12-04)

## Compatibilidade Capacitor/Node

O ambiente de implementação usa Node.js v22.23.4. O projeto foi fixado em Capacitor 8.6.3 (`@capacitor/core`, `android`, `ios` e CLI), com plugins Capacitor 8.x, após o CLI 9 instalado inicialmente emitir requisito Node >=24. Fontes de metadados do npm consultadas durante a instalação:

- https://www.npmjs.com/package/@capacitor/cli/v/8.6.3
- https://www.npmjs.com/package/@capacitor/cli/v/9.0.0

## Vulnerabilidade transitiva `tar`

A árvore original do `@capacitor/cli@8.6.3` resolveu `tar@7.5.24` por meio da faixa declarada `^7.5.3`. A auditoria do npm marcou `tar <=8.0.1` como alto risco; a correção compatível com o runtime foi um override de desenvolvimento para `tar@8.0.2`. Após instalar o override, a auditoria completa reportou zero vulnerabilidades. Isso é uma mitigação local de dependência de ferramenta; não altera o runtime web nem a versão do app publicada.

Referências de advisories retornadas pelo `npm audit`:

- https://github.com/advisories/GHSA-25mm-r35j-6hgm
- https://github.com/advisories/GHSA-mhqm-9wj8-w7r4
- https://github.com/advisories/GHSA-jmj2-9c5q-vw73
- https://github.com/advisories/GHSA-hqgx-p3r3-2cfg
- https://github.com/advisories/GHSA-gvrf-jx37-rjv5
- https://github.com/advisories/GHSA-6wwr-g865-f46r
- https://github.com/advisories/GHSA-4pf9-5fpx-xmr6
- https://github.com/advisories/GHSA-3wwj-8j6r-q339
- https://github.com/advisories/GHSA-98v3-7xjr-fg83
- https://github.com/advisories/GHSA-wpwg-r92p-fjjh
- https://github.com/advisories/GHSA-rgjp-p5j7-w36x
- https://github.com/advisories/GHSA-qv2w-fc3h-pm27
- https://github.com/advisories/GHSA-p96f-8xj2-g85p
- https://github.com/advisories/GHSA-mpg7-vg3p-wc3m
- https://github.com/advisories/GHSA-ffhw-4r4q-5cwv
- https://github.com/advisories/GHSA-7c32-79xj-j3jp
- https://github.com/advisories/GHSA-72fp-85cc-g945
- https://github.com/advisories/GHSA-xm6h-2993-3ch9
- https://github.com/advisories/GHSA-9hmx-4f52-v64x
