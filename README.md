# TA-25N LAB

Painel de análise de aferições e importação de relatórios do calibrador TA-25N. Os exemplos incluídos são fictícios.

## Executar localmente

No Windows, instale Python 3 e execute `iniciar.bat`. A interface abre em `http://127.0.0.1:8765/`. O histórico e os arquivos originais permanecem no navegador utilizado.

## Ponte Node.js em avaliação

`ponte/servidor-node.cjs` é uma alternativa em desenvolvimento e não é iniciada pelo `iniciar.bat` atual. Ela usa apenas recursos nativos do Node.js e escuta no endereço local por padrão. A disponibilização em rede requer configuração e validação pela TI, incluindo HTTPS, controle de acesso e restrições de rede. O histórico continua independente em cada navegador e endereço.

## Dados e privacidade

A pasta `entrada` é ignorada pelo Git, exceto seu marcador vazio. Relatórios reais, cópias de segurança e arquivos de histórico não fazem parte desta cópia. Não adicione dados reais ao repositório sem revisar as permissões de acesso.

## Testes

Os testes de regressão e armazenamento podem ser executados com Node.js: `node tests/regression.cjs` e `node tests/series-store.cjs`.
