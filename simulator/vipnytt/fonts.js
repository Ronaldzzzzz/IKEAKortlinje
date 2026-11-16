// 由 simulator/tools/import_vipnytt_fonts.js 產生，請勿手動修改。
// 字型資料來源：VIPnytt/Kortlinje (https://github.com/VIPnytt/Kortlinje)
// MIT License, Copyright (c) 2026 Jan-Petter Gundersen
'use strict';
const VIPNYTT_FONTS = (() => {
  // 與上游 FontModule 相同：toSymbol(bitmap) / toSymbol(bitmap, offsetY) / toSymbol(bitmap, offsetX, offsetY)
  const S = (bitmap, a, b) => (b === undefined ? { bitmap, offsetX: 0, offsetY: a || 0 } : { bitmap, offsetX: a, offsetY: b });
  const W = (offsetX) => ({ bitmap: [], offsetX, offsetY: 0 });
  const fonts = {};
  fonts["Kortlinje"] = (() => {
    const A = {"exclamationMark":[3,3,3,3,3,3,3,0,3],"percentSign":[225,162,228,8,16,32,78,138,270],"fullStop":[3,3],"latinCapitalLetterA_latinCapitalLetterJ":[[62,99,99,99,127,99,99,99,99],[126,99,99,99,126,99,99,99,126],[62,99,99,96,96,96,99,99,62],[126,99,99,99,99,99,99,99,126],[127,96,96,96,127,96,96,96,127],[127,96,96,96,126,96,96,96,96],[30,99,99,96,96,103,99,99,30],[99,99,99,99,127,99,99,99,99],[63,12,12,12,12,12,12,12,63],[15,6,6,6,6,6,102,102,60]],"latinCapitalLetterL_latinCapitalLetterP":[[96,96,96,96,96,96,96,96,127],[99,119,127,107,99,99,99,99,99],[99,115,115,123,107,111,103,103,99],[62,99,99,99,99,99,99,99,62],[126,99,99,99,99,126,96,96,96]],"latinCapitalLetterR_latinCapitalLetterW":[[126,99,99,99,126,120,108,102,99],[62,99,99,96,62,3,99,99,62],[63,12,12,12,12,12,12,12,12],[99,99,99,99,99,99,99,99,62],[99,99,99,99,99,99,54,28,8],[99,99,99,99,99,107,127,119,99]],"latinCapitalLetterY":[51,51,51,51,51,30,12,12,12],"latinSmallLetterE":[60,102,195,255,192,192,99,62],"latinSmallLetterJ":[3,0,3,3,3,3,51,51,30],"degreeSign":[3,3],"blackHeartSuit":[396,990,2047,2047,1022,508,248,112,32],"anticlockwiseDownwardsAndUpwardsOpenCircleArrows":[2048,36864,49151,36865,34833,32777,65533,9,16],"digitZero_digitNine":[[62,99,99,99,99,99,99,99,62],[12,28,60,12,12,12,12,12,63],[62,99,99,6,12,12,24,48,127],[62,99,99,3,14,3,99,99,62],[6,14,30,54,102,102,127,6,6],[127,96,96,96,126,3,3,3,126],[62,99,99,96,126,99,99,99,62],[127,3,3,3,6,6,12,12,12],[62,99,99,99,62,99,99,99,62],[62,99,99,99,63,3,99,99,62]],"colon":[3,3,0,0,0,3,3]};
    return { name: "Kortlinje", arrays: A, getChar: function (character) {
    if (character >= 48 && character <= 57)
    {
        
        return S(A.digitZero_digitNine[character - 48]);
    }
    if (character >= 65 && character <= 74)
    {
        
        return S(A.latinCapitalLetterA_latinCapitalLetterJ[character - 65]);
    }
    if (character >= 76 && character <= 80)
    {
        
        return S(A.latinCapitalLetterL_latinCapitalLetterP[character - 76]);
    }
    if (character >= 82 && character <= 87)
    {
        
        return S(A.latinCapitalLetterR_latinCapitalLetterW[character - 82]);
    }
    if (character >= 97 && character <= 100)
    {
        
        return S(A.latinCapitalLetterA_latinCapitalLetterJ[character - 97]);
    }
    if (character >= 102 && character <= 105)
    {
        
        return S(A.latinCapitalLetterA_latinCapitalLetterJ[character - 97]);
    }
    if (character >= 108 && character <= 112)
    {
        
        return S(A.latinCapitalLetterL_latinCapitalLetterP[character - 108]);
    }
    if (character >= 114 && character <= 119)
    {
        
        return S(A.latinCapitalLetterR_latinCapitalLetterW[character - 114]);
    }
    switch (character)
    {
    case 32: 
        return W(3);
    case 33: 
        return S(A.exclamationMark);
    case 37: 
        return S(A.percentSign);
    case 46: 
        return S(A.fullStop);
    case 58: 
        return S(A.colon, 1);
    case 89: 
        return S(A.latinCapitalLetterY);
    case 101: 
        return S(A.latinSmallLetterE);
    case 106: 
        return S(A.latinSmallLetterJ);
    case 121: 
        return S(A.latinCapitalLetterY);
    case 176: 
        return S(A.degreeSign, 7);
    case 9829: 
        return S(A.blackHeartSuit);
    case 128260: 
        return S(A.anticlockwiseDownwardsAndUpwardsOpenCircleArrows);
    default:
        return null;
    }
} };
  })();
  fonts["Small"] = (() => {
    const A = {"exclamationMark":[1,1,1,1,1,0,1],"quotationMark":[5,5,5],"numberSign_ampersand":[[10,10,31,10,31,10,10],[4,15,20,14,5,30,4],[24,25,2,4,8,19,3],[48,72,80,32,85,72,52]],"apostrophe":[3,1,2],"leftParenthesis_rightParenthesis":[[1,2,4,4,4,2,1],[4,2,1,1,1,2,4]],"asterisk":[3,3],"plusSign":[4,4,31,4,4],"comma":[1,2],"hyphenMinus":[31],"fullStop":[3,3],"solidus":[1,2,4,8,16],"digitZero_digitNine":[[6,15,9,9,9,15,6],[3,7,3,3,3,3,3],[6,15,1,4,8,15,15],[6,15,1,7,1,15,6],[9,9,15,7,1,1,1],[15,15,8,14,1,15,14],[6,15,8,14,9,15,6],[15,15,2,4,4,4,4],[6,15,9,6,9,15,6],[6,15,9,7,1,15,6]],"colon":[3,3,0,3,3],"semicolon":[3,3,0,3,1,2],"lessThanSign":[1,2,4,8,4,2,1],"equalsSign":[31,0,31],"greaterThanSign_leftSquareBracket":[[8,4,2,1,2,4,8],[14,17,1,2,4,0,4],[14,17,1,13,21,21,14],[14,17,17,17,31,17,17],[30,17,17,30,17,17,30],[14,17,16,16,16,17,14],[28,18,17,17,17,18,28],[31,16,16,30,16,16,31],[31,16,16,28,16,16,16],[14,17,16,16,19,17,14],[17,17,17,31,17,17,17],[7,2,2,2,2,2,7],[7,2,2,2,2,18,12],[17,18,20,24,20,18,17],[16,16,16,16,16,16,31],[17,27,21,17,17,17,17],[17,17,25,21,19,17,17],[14,17,17,17,17,17,14],[30,17,17,30,16,16,16],[14,17,17,17,21,18,13],[30,17,17,30,20,18,17],[15,16,16,14,1,1,30],[31,4,4,4,4,4,4],[17,17,17,17,17,17,14],[17,17,17,17,17,10,4],[17,17,17,21,21,27,17],[17,17,10,4,10,17,17],[17,17,10,4,4,4,4],[31,1,2,4,8,16,31],[7,4,4,4,4,4,7]],"reverseSolidus":[16,8,4,2,1],"rightSquareBracket":[7,1,1,1,1,1,7],"circumflexAccent":[4,10,17],"graveAccent":[4,2,1],"latinSmallLetterA":[14,1,15,17,15],"latinSmallLetterB":[16,16,22,25,17,17,30],"latinSmallLetterC":[14,16,16,17,14],"latinSmallLetterD":[1,1,13,19,17,17,15],"latinSmallLetterE":[14,17,31,16,14],"latinSmallLetterF":[6,9,8,28,8,8,8],"latinSmallLetterG":[15,17,15,1,6],"latinSmallLetterH_latinSmallLetterL":[[16,16,22,25,17,17,17],[2,0,6,2,2,2,7],[1,0,3,1,1,9,6],[16,16,17,18,28,18,17],[6,2,2,2,2,2,7]],"latinSmallLetterM_latinSmallLetterS":[[26,21,21,17,17],[22,25,17,17,17],[14,17,17,17,14],[30,17,30,16,16],[13,19,15,1,1],[22,25,16,16,16],[14,16,14,1,30]],"latinSmallLetterT":[8,8,28,8,9,6],"latinSmallLetterU_latinSmallLetterZ":[[17,17,17,19,13],[17,17,17,10,4],[17,17,21,21,10],[17,10,4,10,17],[17,17,15,1,14],[31,2,4,8,31]],"leftCurlyBracket_rightCurlyBracket":[[1,2,2,4,2,2,1],[1,1,1,1,1,1,1],[4,2,2,1,2,2,4]],"degreeSign":[3,3],"latinCapitalLetterAWithDiaeresis":[17,14,17,17,31,17,17],"latinCapitalLetterAWithRingAbove":[14,14,31,17,31,17,17],"latinCapitalLetterAe":[31,36,62,36,39],"latinCapitalLetterOWithDiaeresis":[17,0,31,17,17,17,14],"latinCapitalLetterOWithStroke":[15,19,21,25,30],"latinSmallLetterSharpS":[14,17,17,31,17,17,23],"latinSmallLetterAWithDiaeresis":[17,14,1,15,17,15],"latinSmallLetterAWithRingAbove":[14,14,14,1,15,17,15],"latinSmallLetterAe":[126,9,127,72,127],"latinSmallLetterOWithDiaeresis":[17,14,17,17,17,14],"latinSmallLetterOWithStroke":[14,19,21,25,14],"latinSmallLetterUWithDiaeresis":[17,0,17,17,19,13],"greekSmallLetterPi":[31,10,10,10,10],"antennaWithBars":[1,5,21,85]};
    return { name: "Small", arrays: A, getChar: function (character) {
    if (character >= 35 && character <= 38)
    {
        
        return S(A.numberSign_ampersand[character - 35]);
    }
    if (character == 40 || character == 41)
    {
        
        return S(A.leftParenthesis_rightParenthesis[character - 40]);
    }
    if (character >= 48 && character <= 57)
    {
        
        return S(A.digitZero_digitNine[character - 48]);
    }
    if (character >= 62 && character <= 88)
    {
        
        return S(A.greaterThanSign_leftSquareBracket[character - 62]);
    }
    if (character >= 104 && character <= 108)
    {
        
        return S(A.latinSmallLetterH_latinSmallLetterL[character - 104]);
    }
    if (character >= 109 && character <= 115)
    {
        
        return S(A.latinSmallLetterM_latinSmallLetterS[character - 109]);
    }
    if (character >= 117 && character <= 122)
    {
        
        return S(A.latinSmallLetterU_latinSmallLetterZ[character - 117]);
    }
    if (character >= 123 && character <= 125)
    {
        
        return S(A.leftCurlyBracket_rightCurlyBracket[character - 123]);
    }
    switch (character)
    {
    case 32: 
        return W(3);
    case 33: 
        return S(A.exclamationMark);
    case 34: 
        return S(A.quotationMark, 3);
    case 39: 
        return S(A.apostrophe, 3);
    case 42: 
        return S(A.asterisk, 4);
    case 43: 
        return S(A.plusSign, 1);
    case 44: 
        return S(A.comma);
    case 45: 
        return S(A.hyphenMinus, 2);
    case 46: 
        return S(A.fullStop);
    case 47: 
        return S(A.solidus);
    case 58: 
        return S(A.colon);
    case 59: 
        return S(A.semicolon);
    case 60: 
        return S(A.lessThanSign);
    case 61: 
        return S(A.equalsSign, 1);
    case 92: 
        return S(A.reverseSolidus);
    case 93: 
        return S(A.rightSquareBracket);
    case 94: 
        return S(A.circumflexAccent, 3);
    case 95: 
        return S(A.hyphenMinus);
    case 96: 
        return S(A.graveAccent, 3);
    case 97: 
        return S(A.latinSmallLetterA);
    case 98: 
        return S(A.latinSmallLetterB);
    case 99: 
        return S(A.latinSmallLetterC);
    case 100: 
        return S(A.latinSmallLetterD);
    case 101: 
        return S(A.latinSmallLetterE);
    case 102: 
        return S(A.latinSmallLetterF);
    case 103: 
        return S(A.latinSmallLetterG);
    case 116: 
        return S(A.latinSmallLetterT);
    case 176: 
        return S(A.degreeSign, 4);
    case 196: 
        return S(A.latinCapitalLetterAWithDiaeresis);
    case 197: 
        return S(A.latinCapitalLetterAWithRingAbove);
    case 198: 
        return S(A.latinCapitalLetterAe);
    case 214: 
        return S(A.latinCapitalLetterOWithDiaeresis);
    case 216: 
        return S(A.latinCapitalLetterOWithStroke);
    case 223: 
        return S(A.latinSmallLetterSharpS);
    case 228: 
        return S(A.latinSmallLetterAWithDiaeresis);
    case 229: 
        return S(A.latinSmallLetterAWithRingAbove);
    case 230: 
        return S(A.latinSmallLetterAe);
    case 246: 
        return S(A.latinSmallLetterOWithDiaeresis);
    case 248: 
        return S(A.latinSmallLetterOWithStroke);
    case 252: 
        return S(A.latinSmallLetterUWithDiaeresis);
    case 960: 
        return S(A.greekSmallLetterPi);
    case 128246: 
        return S(A.antennaWithBars);
    default:
        return null;
    }
} };
  })();
  fonts["Mini"] = (() => {
    const A = {"plusSign":[2,7,2],"comma":[1,2],"hyphenMinus":[7],"fullStop":[1],"digitZero_digitNine":[[7,5,5,5,7],[2,6,2,2,7],[7,1,7,4,7],[7,1,7,1,7],[5,5,7,1,1],[7,4,7,1,7],[7,4,7,5,7],[7,1,1,1,1],[7,5,7,5,7],[7,5,7,1,7]],"colon":[1,0,1],"equalsSign":[7,0,7],"latinCapitalLetterA_rightSquareBracket":[[2,5,7,5,5],[6,5,6,5,6],[7,4,4,4,7],[6,5,5,5,6],[7,4,6,4,7],[7,4,6,4,4],[3,4,7,5,6],[5,5,7,5,5],[1,1,1,1,1],[1,1,1,5,7],[5,5,6,7,5],[4,4,4,4,7],[17,27,21,17,17],[17,25,21,19,17],[2,5,5,5,2],[6,5,6,4,4],[2,5,5,7,3],[6,5,6,6,5],[7,4,7,1,7],[7,2,2,2,2],[5,5,5,5,7],[5,5,5,5,2],[21,21,21,21,10],[5,5,2,5,5],[5,5,5,2,2],[7,1,2,4,7],[3,2,2,2,3],[6,2,2,2,1],[3,1,1,1,3]],"latinSmallLetterA":[6,1,3,5,7],"latinSmallLetterB":[4,6,5,6],"latinSmallLetterC":[3,4,3],"latinSmallLetterD":[1,3,5,3],"latinSmallLetterE_latinSmallLetterG":[[2,5,7,4,3],[3,2,7,2,2],[3,5,7,7,2]],"latinSmallLetterH_latinSmallLetterI":[[4,4,6,5],[1,0,1,1]],"latinSmallLetterJ":[1,0,1,1,2],"latinSmallLetterK_latinSmallLetterL":[[5,6,6,5],[1,1,1,1]],"latinSmallLetterM_latinSmallLetterN":[[10,21,21],[6,5,5]],"latinSmallLetterO_latinSmallLetterR":[[2,5,5,2],[6,5,6,4],[3,5,3,3],[5,6,4,4]],"latinSmallLetterS":[3,4,2,1,6],"latinSmallLetterT":[2,7,2,3],"latinSmallLetterU_latinSmallLetterX":[[5,5,3],[5,5,2],[21,21,14],[5,7,5]],"latinSmallLetterY":[5,5,2,2],"latinSmallLetterZ":[7,2,7],"verticalLine":[1,1,1,1,1],"degreeSign":[3,3],"greekSmallLetterPi":[31,10,10,10]};
    return { name: "Mini", arrays: A, getChar: function (character) {
    if (character >= 48 && character <= 57)
    {
        
        return S(A.digitZero_digitNine[character - 48]);
    }
    if (character >= 65 && character <= 93)
    {
        
        return S(A.latinCapitalLetterA_rightSquareBracket[character - 65]);
    }
    if (character >= 101 && character <= 103)
    {
        
        return S(A.latinSmallLetterE_latinSmallLetterG[character - 101]);
    }
    if (character == 104 || character == 105)
    {
        
        return S(A.latinSmallLetterH_latinSmallLetterI[character - 104]);
    }
    if (character == 107 || character == 108)
    {
        
        return S(A.latinSmallLetterK_latinSmallLetterL[character - 107]);
    }
    if (character == 109 || character == 110)
    {
        
        return S(A.latinSmallLetterM_latinSmallLetterN[character - 109]);
    }
    if (character >= 111 && character <= 114)
    {
        
        return S(A.latinSmallLetterO_latinSmallLetterR[character - 111]);
    }
    if (character >= 117 && character <= 120)
    {
        
        return S(A.latinSmallLetterU_latinSmallLetterX[character - 117]);
    }
    switch (character)
    {
    case 32: 
        return W(3);
    case 43: 
        return S(A.plusSign, 1);
    case 44: 
        return S(A.comma);
    case 45: 
        return S(A.hyphenMinus, 2);
    case 46: 
        return S(A.fullStop);
    case 58: 
        return S(A.colon, 1);
    case 61: 
        return S(A.equalsSign, 1);
    case 95: 
        return S(A.hyphenMinus);
    case 97: 
        return S(A.latinSmallLetterA);
    case 98: 
        return S(A.latinSmallLetterB);
    case 99: 
        return S(A.latinSmallLetterC);
    case 100: 
        return S(A.latinSmallLetterD);
    case 106: 
        return S(A.latinSmallLetterJ);
    case 115: 
        return S(A.latinSmallLetterS);
    case 116: 
        return S(A.latinSmallLetterT);
    case 121: 
        return S(A.latinSmallLetterY);
    case 122: 
        return S(A.latinSmallLetterZ);
    case 124: 
        return S(A.verticalLine);
    case 176: 
        return S(A.degreeSign, 3);
    case 960: 
        return S(A.greekSmallLetterPi);
    default:
        return null;
    }
} };
  })();
  fonts["Micro"] = (() => {
    const A = {"quotationMark":[3],"apostrophe":[1],"leftParenthesis_rightParenthesis":[[1,2,1],[2,1,2]],"plusSign":[2,7,2],"hyphenMinus":[7],"solidus_greaterThanSign":[[1,2,4],[7,5,7],[3,1,1],[6,2,3],[7,3,7],[5,7,1],[3,2,6],[4,7,7],[7,3,1],[7,7,7],[7,7,1],[1,0,1],[1,0,3],[1,2,1],[7,0,7],[2,1,2]],"latinLetterA_latinLetterZ":[[3,7,7],[4,7,7],[7,4,7],[1,7,7],[7,6,7],[7,6,4],[7,7,7],[5,7,5],[7,2,7],[7,2,6],[5,6,5],[4,4,7],[7,7,5],[7,5,5],[7,5,7],[7,7,4],[7,7,1],[7,6,5],[3,2,6],[7,2,2],[5,5,7],[5,5,2],[5,7,7],[5,2,5],[5,7,2],[6,2,3]],"leftSquareBracket_rightSquareBracket":[[3,2,3],[4,2,1],[3,1,3]],"circumflexAccent":[2,5],"leftCurlyBracket_rightCurlyBracket":[[1,6,1],[1,1,1],[4,3,4]]};
    return { name: "Micro", arrays: A, getChar: function (character) {
    if (character == 40 || character == 41)
    {
        
        return S(A.leftParenthesis_rightParenthesis[character - 40]);
    }
    if (character >= 47 && character <= 62)
    {
        
        return S(A.solidus_greaterThanSign[character - 47]);
    }
    if (character >= 65 && character <= 90)
    {
        
        return S(A.latinLetterA_latinLetterZ[character - 65]);
    }
    if (character >= 88 && character <= 93)
    {
        
        return S(A.leftSquareBracket_rightSquareBracket[character - 88]);
    }
    if (character >= 97 && character <= 122)
    {
        
        return S(A.latinLetterA_latinLetterZ[character - 97]);
    }
    if (character >= 123 && character <= 125)
    {
        
        return S(A.leftCurlyBracket_rightCurlyBracket[character - 123]);
    }
    switch (character)
    {
    case 32: 
        return W(3);
    case 34: 
        return S(A.quotationMark, 2);
    case 39: 
    case 42:  
    case 96:  
    case 176: 
        return S(A.apostrophe, 2);
    case 43: 
        return S(A.plusSign);
    case 44: 
    case 46: 
        return S(A.apostrophe);
    case 45: 
        return S(A.hyphenMinus, 1);
    case 94: 
        return S(A.circumflexAccent, 1);
    case 95: 
        return S(A.hyphenMinus);
    default:
        return null;
    }
} };
  })();
  fonts["Medium"] = (() => {
    const A = {"digitZero_digitNine":[[30,51,51,51,51,51,30],[3,7,15,3,3,3,3],[30,51,3,14,24,48,63],[30,51,3,14,3,51,30],[51,51,51,31,3,3,3],[63,48,48,62,3,51,30],[30,51,48,62,51,51,30],[63,3,6,12,12,12,12],[30,51,51,30,51,51,30],[30,51,51,31,3,51,30]],"latinCapitalLetterI":[63,12,12,12,12,12,63],"latinCapitalLetterO":[30,63,51,51,51,63,30],"latinSmallLetterO":[14,31,27,31,14]};
    return { name: "Medium", arrays: A, getChar: function (character) {
    if (character >= 48 && character <= 57)
    {
        
        return S(A.digitZero_digitNine[character - 48]);
    }
    switch (character)
    {
    case 32: 
        return W(6);
    case 73: 
        return S(A.latinCapitalLetterI);
    case 79: 
        return S(A.latinCapitalLetterO);
    case 111: 
        return S(A.latinSmallLetterO);
    default:
        return null;
    }
} };
  })();
  fonts["Medium bold"] = (() => {
    const A = {"digitZero_digitNine":[[30,63,63,63,63,63,30],[3,7,15,3,3,3,3],[30,63,3,14,24,63,63],[30,63,3,15,3,63,30],[63,63,63,31,3,3,3],[63,63,48,62,3,63,30],[30,63,48,62,63,63,30],[63,63,6,12,12,12,12],[30,63,63,30,63,63,30],[30,63,63,31,3,63,30]],"latinCapitalLetterI":[63,12,12,12,12,12,63],"latinCapitalLetterO":[30,63,63,63,63,63,30],"latinSmallLetterO":[14,31,31,31,14]};
    return { name: "Medium bold", arrays: A, getChar: function (character) {
    if (character >= 48 && character <= 57)
    {
        
        return S(A.digitZero_digitNine[character - 48]);
    }
    switch (character)
    {
    case 32: 
        return W(6);
    case 73: 
        return S(A.latinCapitalLetterI);
    case 79: 
        return S(A.latinCapitalLetterO);
    case 111: 
        return S(A.latinSmallLetterO);
    default:
        return null;
    }
} };
  })();
  fonts["Medium wide"] = (() => {
    const A = {"digitZero_digitNine":[[62,99,103,107,115,99,62],[3,7,15,3,3,3,3],[126,3,3,62,96,99,127],[62,99,3,31,3,99,62],[99,99,99,63,3,3,3],[127,99,96,126,3,99,62],[62,99,96,126,99,99,62],[127,67,7,12,24,24,24],[62,99,99,62,99,99,62],[62,99,99,63,3,99,62]],"latinCapitalLetterI":[7,2,2,2,2,2,7],"latinCapitalLetterO":[30,33,33,33,33,33,30],"latinSmallLetterO":[14,17,17,17,14]};
    return { name: "Medium wide", arrays: A, getChar: function (character) {
    if (character >= 48 && character <= 57)
    {
        
        return S(A.digitZero_digitNine[character - 48]);
    }
    switch (character)
    {
    case 32: 
        return W(6);
    case 73: 
        return S(A.latinCapitalLetterI);
    case 79: 
        return S(A.latinCapitalLetterO);
    case 111: 
        return S(A.latinSmallLetterO);
    default:
        return null;
    }
} };
  })();
  fonts["Large"] = (() => {
    const A = {"exclamationMark":[3,3,3,3,3,0,3,3],"latinCapitalLetterI":[63,12,12,12,12,12,12,63],"latinCapitalLetterR":[62,51,51,50,60,51,51,51],"latinCapitalLetterU":[51,51,51,51,51,51,63,31],"greekSmallLetterPi":[255,255,36,36,36,36,37,194]};
    return { name: "Large", arrays: A, getChar: function (character) {
    switch (character)
    {
    case 32: 
        return W(6);
    case 33: 
        return S(A.exclamationMark);
    case 73: 
        return S(A.latinCapitalLetterI);
    case 82: 
        return S(A.latinCapitalLetterR);
    case 85: 
        return S(A.latinCapitalLetterU);
    case 960: 
        return S(A.greekSmallLetterPi);
    default:
        return null;
    }
} };
  })();
  return fonts;
})();
if (typeof module !== 'undefined') module.exports = VIPNYTT_FONTS;
