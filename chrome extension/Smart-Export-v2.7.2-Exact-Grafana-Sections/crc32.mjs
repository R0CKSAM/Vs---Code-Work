/* ZIP entry checksum shared by the Excel and CSV archive writers. */
const table=new Uint32Array(256);
for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=(c&1)?0xEDB88320^(c>>>1):c>>>1;table[n]=c>>>0;}
export function crc32(data){let crc=0xFFFFFFFF;for(const byte of data)crc=table[(crc^byte)&0xFF]^(crc>>>8);return(crc^0xFFFFFFFF)>>>0;}
