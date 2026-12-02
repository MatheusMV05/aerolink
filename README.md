![AeroLink: compartilhe sua tela por um link](docs/banner.jpg)

# <img src="public/icon.png" width="36" alt=""> AeroLink

Compartilhe a tela do seu PC por um link. Quem recebe assiste no navegador, sem instalar nada.

**[Baixar para Windows](https://github.com/MatheusMV05/aerolink/releases/latest/download/CompartilharTela.exe)** · **[Baixar para Linux](https://github.com/MatheusMV05/aerolink/releases/latest/download/CompartilharTela-linux)**

## Como usar

1. Abra o `CompartilharTela.exe`. No Linux, rode no terminal: `chmod +x CompartilharTela-linux && ./CompartilharTela-linux`. Para rodar direto do código, use `iniciar.bat` ou `./iniciar.sh` (requer Node 22.9+).
2. Copie o link e envie. Quem recebe só precisa abrir no navegador.
3. Clique em **Compartilhar tela**.

Deixe a janela do terminal aberta enquanto usar. O link muda a cada vez que o app é aberto; quem tem o link consegue assistir (até 20 pessoas). Só quem está neste computador pode transmitir.

O vídeo vai direto do seu navegador para cada pessoa, então cada uma consome sua banda de upload.

## Redes que bloqueiam conexão direta

Alguns celulares em 4G/5G e redes de empresa precisam de um relay (TURN). Crie uma chave em Cloudflare > Realtime > TURN e salve em um arquivo `.env`:

    TURN_KEY_ID=...
    TURN_KEY_API_TOKEN=...

## Executável para outras pessoas

Baixe a versão mais recente (64 bits, não precisa instalar nada):

- Windows: https://github.com/MatheusMV05/aerolink/releases/latest/download/CompartilharTela.exe
- Linux: https://github.com/MatheusMV05/aerolink/releases/latest/download/CompartilharTela-linux

Ele se atualiza sozinho: baixa a versão nova em segundo plano, confere e passa a usá-la na próxima abertura. Seu `.env` não vai junto; quem quiser TURN coloca o próprio `.env` ao lado do executável.

## Publicar uma versão nova

Faça commit das mudanças e rode:

    npm run release

Isso testa, aumenta a versão e envia a tag. O GitHub Actions testa de novo, gera os executáveis de Windows e Linux e publica. Para gerar só no seu PC (para o sistema dele): `npm run build`. No Linux, use a Node oficial de nodejs.org; a das distribuições costuma não gerar executáveis.

## Licença e contribuições

O AeroLink é software livre sob a [GPL-3.0](LICENSE). Veja [como contribuir](CONTRIBUTING.md): qualquer pessoa pode propor mudanças, e quem mantém o projeto decide o que entra e publica as versões.
