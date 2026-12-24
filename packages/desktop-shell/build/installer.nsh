; Quem sobrevive ao Bento roda de uma cópia (platform/outlivingLaunch.ts). Atualizar não mexe nela. Ao
; desinstalar, sai a que ninguém usa: com terminal aberto, o Windows não deixa apagar o executável.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    FindFirst $R1 $R2 "$LOCALAPPDATA\bento\runtime\*.*"
    ${doWhile} $R2 != ""
      ${if} $R2 != "."
      ${andIf} $R2 != ".."
        ClearErrors
        Delete "$LOCALAPPDATA\bento\runtime\$R2\bento-node.exe"
        ${ifNot} ${errors}
          RMDir /r "$LOCALAPPDATA\bento\runtime\$R2"
        ${endIf}
      ${endIf}
      FindNext $R1 $R2
    ${loop}
    FindClose $R1
    RMDir "$LOCALAPPDATA\bento\runtime"
  ${endIf}
!macroend
