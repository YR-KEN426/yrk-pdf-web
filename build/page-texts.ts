import type { Language } from '../src/i18n/index.ts';

export interface PageText {
  title: string;
  description: string;
  /** The rest is not on the home page, which has its own heading. */
  heading?: string;
  lead?: string;
  choose?: string;
  /** Name in lists of links. */
  name: string;
  /** What the picture-less part of the page says. Written by us as HTML. */
  steps?: string[];
  notes?: string[];
  questions: [question: string, answer: string][];
}

export interface SitePage {
  /** Address without the language. Empty for the home page. */
  path: string;
  /** The tool that the main button opens. */
  tool?: string;
  /** Other pages that help with the same work. */
  related: string[];
  texts: Record<Language, PageText>;
}

/** Say only what the web version does. The same facts are in `src/i18n` and `plan.md`. */
export const sitePages: SitePage[] = [
  {
    path: '',
    related: [],
    texts: {
      th: {
        title: 'YRK PDF Web — รวม แยก และแปลง PDF ในเบราว์เซอร์',
        description: 'รวม แยก แก้ข้อความ ใส่ลายเซ็น ประทับตรา แปลงรูปเป็น PDF และเปิดแบบ DWG ในเบราว์เซอร์ ใช้ฟรี ไม่ต้องสมัคร ไฟล์ไม่ถูกอัปโหลด',
        name: 'หน้าแรก',
        questions: [
          ['ไฟล์ของฉันถูกส่งไปที่ไหนหรือไม่', 'ไม่ส่ง ไฟล์ถูกเปิดและแก้ในเบราว์เซอร์บนเครื่องของคุณโดยไม่อัปโหลด อ่านเพิ่มได้ใน<a href="/privacy/">นโยบายความเป็นส่วนตัว</a>'],
          ['ใช้ฟรีหรือไม่ ต้องสมัครหรือเปล่า', 'ใช้ฟรีทั้ง 16 เครื่องมือ ไม่ต้องสมัคร และไฟล์ที่ได้ไม่มีลายน้ำของเว็บ'],
          ['ใช้บนมือถือได้หรือไม่', 'ได้ ใช้ผ่านเบราว์เซอร์บนมือถือ แท็บเล็ต และคอมพิวเตอร์ PDF, AI และรูปรวมกันไม่เกิน 100 MB ส่วนแบบ DWG หรือ DXF ไฟล์ละไม่เกิน 20 MB บนคอมพิวเตอร์ และ 5 MB บนมือถือ'],
          ['รุ่นเว็บต่างจากโปรแกรม Windows อย่างไร', 'รุ่นเว็บเหมาะกับงานด่วน ส่วน <a href="https://pdf.yrklab.com">YRK PDF สำหรับ Windows</a> มี 34 เครื่องมือ เช่น แปลงเป็น Word และ Excel อ่านสแกนภาษาไทย และออก e-Tax ใช้ฟรีเหมือนกัน'],
        ],
      },
      en: {
        title: 'YRK PDF Web — Merge, split and convert PDFs in your browser',
        description: 'Merge, split and sign PDFs, edit text, add stamps, turn images into PDFs and open DWG drawings in your browser. Free, no sign-up, and files are not uploaded.',
        name: 'Home',
        questions: [
          ['Are my files sent anywhere?', 'No. Your browser opens and changes files on your device without uploading them. Read more in the <a href="/en/privacy/">privacy policy</a>.'],
          ['Is it free, and do I need an account?', 'All 16 tools are free and need no account. The site does not add its own watermark to your files.'],
          ['Does it work on a phone?', 'Yes, in the browser of a phone, tablet or computer. PDFs, AI files and images can be up to 100 MB together. A DWG or DXF drawing can be up to 20 MB on a computer and 5 MB on a phone.'],
          ['How is it different from the Windows program?', 'The web version is for quick jobs. <a href="https://pdf.yrklab.com/en/">YRK PDF for Windows</a> has 34 tools, such as converting to Word and Excel, reading Thai scans and issuing e-Tax documents. It is also free.'],
        ],
      },
    },
  },
  {
    path: 'merge-pdf/',
    tool: 'merge',
    related: ['split-pdf/', 'jpg-to-pdf/', 'sign-pdf/'],
    texts: {
      th: {
        title: 'รวมไฟล์ PDF ฟรี ไม่ต้องอัปโหลด | YRK PDF Web',
        description: 'รวม PDF หลายไฟล์เป็นไฟล์เดียวในเบราว์เซอร์ เรียงลำดับไฟล์และหน้าได้ ใส่รูปรวมไปด้วยได้ ใช้ฟรี ไม่ต้องสมัคร ไฟล์ไม่ถูกอัปโหลด',
        heading: 'รวมไฟล์ PDF',
        lead: 'รวมหลายไฟล์เป็น PDF เดียว เรียงลำดับได้ทั้งไฟล์และหน้า',
        choose: 'เลือกไฟล์ที่จะรวม',
        name: 'รวมไฟล์ PDF',
        steps: ['กด "เลือกไฟล์ที่จะรวม" แล้วเลือกหลายไฟล์พร้อมกัน เลือก PDF ปนกับรูปได้', 'ลากหรือใช้ปุ่มลูกศรเพื่อเรียงลำดับไฟล์ แล้วกด "ใช้ลำดับนี้"', 'ถ้าต้องการ ให้ลากเรียงทีละหน้า หมุน หรือลบหน้าที่ไม่ใช้', 'กด "บันทึก PDF" เพื่อดาวน์โหลดไฟล์ที่รวมแล้ว'],
        notes: ['ทุกไฟล์รวมกันไม่เกิน 100 MB', 'ถ้าไฟล์เดิมมีลายเซ็นดิจิทัล ลายเซ็นนั้นจะใช้ไม่ได้ในไฟล์ใหม่ ให้เก็บต้นฉบับไว้', 'ไฟล์ใหม่จะไม่มีรหัสผ่าน แม้ไฟล์เดิมจะมี'],
        questions: [
          ['รวมได้กี่ไฟล์', 'เลือกได้หลายไฟล์ โดยทุกไฟล์รวมกันต้องไม่เกิน 100 MB'],
          ['รวม PDF กับรูป JPG ได้หรือไม่', 'ได้ เลือก PDF และรูปพร้อมกัน แล้วเลือกขนาดหน้าของรูปเป็น A4, Letter หรือตามขนาดรูป'],
          ['ไฟล์ที่มีรหัสผ่านรวมได้หรือไม่', 'ได้ ถ้าคุณรู้รหัสผ่าน เว็บจะถามรหัสตอนเปิด และใช้รหัสในแท็บนี้เท่านั้น'],
        ],
      },
      en: {
        title: 'Merge PDF files free, without uploading | YRK PDF Web',
        description: 'Combine several PDFs into one in your browser. Arrange files and pages, and add images too. Free, no sign-up, and files are not uploaded.',
        heading: 'Merge PDF files',
        lead: 'Combine several files into one PDF, and arrange both the files and the pages.',
        choose: 'Choose files to merge',
        name: 'Merge PDF files',
        steps: ['Press "Choose files to merge" and select several files at once. PDFs and images can be mixed.', 'Drag the files or use the arrow buttons to set the order, then confirm it.', 'If you like, drag single pages, rotate them or delete the ones you do not need.', 'Press "Save PDF" to download the merged file.'],
        notes: ['All files together can be up to 100 MB.', 'A digital signature in an original will not be valid in the new file, so keep the original.', 'The new file has no password, even if an original had one.'],
        questions: [
          ['How many files can I merge?', 'You can merge several files with a combined size of up to 100 MB.'],
          ['Can I merge PDFs with JPG images?', 'Yes. Choose PDFs and images together, then make the image pages A4, Letter or the size of each image.'],
          ['Can I merge a file with a password?', 'Yes, if you know the password. The site asks for it when it opens the file, and uses it only in that tab.'],
        ],
      },
    },
  },
  {
    path: 'split-pdf/',
    tool: 'split',
    related: ['merge-pdf/', 'edit-pdf-text/', 'jpg-to-pdf/'],
    texts: {
      th: {
        title: 'แยกไฟล์ PDF และดึงหน้าออก ฟรี | YRK PDF Web',
        description: 'แยก PDF ตามช่วงหน้า หรือกำหนดจำนวนหน้าต่อไฟล์ ดึงเฉพาะหน้าที่ต้องการได้ในเบราว์เซอร์ ใช้ฟรี ไม่ต้องสมัคร ไฟล์ไม่ถูกอัปโหลด',
        heading: 'แยกไฟล์ PDF',
        lead: 'แยกตามช่วงหน้า กำหนดจำนวนหน้าต่อไฟล์ หรือเก็บเฉพาะหน้าที่ต้องการ',
        choose: 'เลือกไฟล์ที่จะแยก',
        name: 'แยกไฟล์ PDF',
        steps: ['กด "เลือกไฟล์ที่จะแยก" แล้วเลือก PDF', 'เลือก "ตามช่วงหน้า" แล้วพิมพ์ เช่น 1-3, 5, 8- หรือเลือก "ทุกกี่หน้าต่อไฟล์"', 'ดูจำนวนไฟล์ที่จะได้ แล้วกด "แยกไฟล์"', 'ถ้าได้หลายไฟล์ เว็บจะรวมมาให้ใน ZIP ไฟล์เดียว'],
        notes: ['ช่วง 8- หมายถึงตั้งแต่หน้า 8 ถึงหน้าสุดท้าย', 'ถ้าต้องการแค่บางหน้าเป็นไฟล์เดียว ให้เลือกหน้าเหล่านั้น กด "เก็บเฉพาะที่เลือก" แล้วบันทึก', 'ไฟล์ไม่เกิน 100 MB'],
        questions: [
          ['แยก PDF เป็นไฟล์ละหน้าได้หรือไม่', 'ได้ เลือก "ทุกกี่หน้าต่อไฟล์" แล้วใส่เลข 1 แยกได้ครั้งละไม่เกิน 500 ไฟล์'],
          ['ไฟล์ต้นฉบับเปลี่ยนหรือไม่', 'ไม่เปลี่ยน เว็บสร้างไฟล์ใหม่ให้ดาวน์โหลด'],
        ],
      },
      en: {
        title: 'Split a PDF or extract pages free | YRK PDF Web',
        description: 'Split a PDF by page range or every N pages, or keep only the pages you need. Free to use in your browser, with no sign-up and no file uploads.',
        heading: 'Split a PDF',
        lead: 'Split by page range or every N pages, or keep only the pages you need.',
        choose: 'Choose a file to split',
        name: 'Split a PDF',
        steps: ['Press "Choose a file to split" and select a PDF.', 'Split by page range, for example 1-3, 5, 8-, or by a number of pages per file.', 'Check how many files you will get, then confirm.', 'Several files arrive together in one ZIP file.'],
        notes: ['The range 8- means from page 8 to the last page.', 'To get some pages as one file, select them, keep only the selected pages, then save.', 'The file can be up to 100 MB.'],
        questions: [
          ['Can I make one file per page?', 'Yes. Split by a number of pages per file, and enter 1. One split can make up to 500 files.'],
          ['Does the original change?', 'No. The site makes new files for you to download.'],
        ],
      },
    },
  },
  {
    path: 'edit-pdf-text/',
    tool: 'edit',
    related: ['sign-pdf/', 'certified-copy-stamp/', 'merge-pdf/'],
    texts: {
      th: {
        title: 'แก้ไขข้อความใน PDF ฟรี รองรับภาษาไทย | YRK PDF Web',
        description: 'แก้คำใน PDF ทีละบรรทัด หรือพิมพ์ข้อความไทยและอังกฤษเพิ่มลงบนหน้า ทำในเบราว์เซอร์ ใช้ฟรี ไม่ต้องสมัคร ไฟล์ไม่ถูกอัปโหลด',
        heading: 'แก้ไขข้อความใน PDF',
        lead: 'แก้คำเดิมทีละบรรทัด หรือพิมพ์ไทยและอังกฤษเพิ่มลงบนหน้า',
        choose: 'เลือกไฟล์ที่จะแก้',
        name: 'แก้ไขข้อความใน PDF',
        steps: ['กด "เลือกไฟล์ที่จะแก้" แล้วเลือก PDF', 'เลือกบรรทัดที่มีแถบสี แล้วพิมพ์ข้อความใหม่', 'กด "แก้ในไฟล์" เว็บจะตรวจผลก่อนนำไปใช้', 'กด "บันทึก PDF" เพื่อดาวน์โหลด'],
        notes: ['บรรทัดที่แก้จะเป็นฟอนต์ Sarabun ตัวอักษรอาจต่างจากเดิม', 'หน้าสแกนเป็นรูป จึงแก้คำเดิมไม่ได้ ใช้ "เพิ่มข้อความ" แทนได้', 'ข้อความเดิมอาจยังอยู่ที่อื่นในไฟล์ เช่น บุ๊กมาร์ก จึงไม่ควรใช้ปิดข้อมูลลับ', 'การแก้ไฟล์ทำให้ลายเซ็นดิจิทัลเดิมใช้ไม่ได้'],
        questions: [
          ['แก้ข้อความภาษาไทยได้หรือไม่', 'ได้ พิมพ์ไทยและอังกฤษได้ทั้งตอนแก้บรรทัดเดิมและตอนเพิ่มข้อความใหม่'],
          ['ทำไมบางบรรทัดแก้ไม่ได้', 'บางบรรทัดมีรูปแบบพิเศษ หรือไฟล์เก็บตัวอักษรของบรรทัดนั้นไว้ไม่ครบ ถ้าแก้บรรทัดเดิมไม่ได้ ให้ใช้ "เพิ่มข้อความ" แทน'],
          ['เลือกฟอนต์เองได้หรือไม่', 'รุ่นเว็บใช้ Sarabun เท่านั้น ถ้าต้องการเลือกฟอนต์ ใช้ <a href="https://pdf.yrklab.com">โปรแกรม Windows</a> ซึ่งฟรีเหมือนกัน'],
        ],
      },
      en: {
        title: 'Edit text in a PDF free, Thai supported | YRK PDF Web',
        description: 'Change words in a PDF line by line, or add new Thai or English text. Free to use in your browser, with no sign-up and no file uploads.',
        heading: 'Edit text in a PDF',
        lead: 'Change existing words line by line, or type new Thai or English text on the page.',
        choose: 'Choose a file to edit',
        name: 'Edit text in a PDF',
        steps: ['Press "Choose a file to edit" and select a PDF.', 'Choose a highlighted line and type the new text.', 'Confirm the change. The site checks the result before it uses it.', 'Press "Save PDF" to download the file.'],
        notes: ['A changed line uses the Sarabun font, so its letters may look different.', 'A scanned page is a picture, so its words cannot be changed. Add new text instead.', 'The old text may remain elsewhere in the file, such as in bookmarks. Do not use this to hide confidential information.', 'Changing a file makes its digital signature invalid.'],
        questions: [
          ['Can I edit Thai text?', 'Yes. You can type Thai and English, both when you change a line and when you add new text.'],
          ['Why can some lines not be edited?', 'Some lines use special formatting, or the PDF is missing some of their characters. If a line cannot be changed, use "Add text" instead.'],
          ['Can I choose the font?', 'The web version uses only Sarabun. To choose a font, use the <a href="https://pdf.yrklab.com/en/">Windows program</a>, which is also free.'],
        ],
      },
    },
  },
  {
    path: 'sign-pdf/',
    tool: 'signature',
    related: ['certified-copy-stamp/', 'edit-pdf-text/', 'merge-pdf/'],
    texts: {
      th: {
        title: 'ใส่ลายเซ็นใน PDF ฟรี บนคอมและมือถือ | YRK PDF Web',
        description: 'เซ็นชื่อใน PDF ด้วยการวาด พิมพ์ชื่อ หรือใช้รูปลายเซ็น เว็บไม่เก็บลายเซ็นไว้ ใช้ฟรี ไม่ต้องสมัคร ไฟล์ไม่ถูกอัปโหลด',
        heading: 'ใส่ลายเซ็นใน PDF',
        lead: 'วาดด้วยนิ้วหรือเมาส์ พิมพ์ชื่อ หรือใช้รูปถ่ายลายเซ็น',
        choose: 'เลือกไฟล์ที่จะเซ็น',
        name: 'ใส่ลายเซ็นใน PDF',
        steps: ['กด "เลือกไฟล์ที่จะเซ็น" แล้วเลือก PDF', 'เลือกว่าจะวาดเอง พิมพ์ชื่อ หรือใช้รูปลายเซ็น', 'ลากลายเซ็นไปวางในตำแหน่งที่ต้องการ และลากมุมเพื่อปรับขนาด', 'กด "ใส่ในหน้า" แล้วกด "บันทึก PDF"'],
        notes: ['เป็นภาพลายเซ็นบนหน้า ไม่ใช่ลายเซ็นดิจิทัลที่มีใบรับรอง', 'เว็บไม่เก็บลายเซ็นไว้ เมื่อปิดแท็บแล้วต้องใส่ใหม่ในครั้งหน้า', 'ถ้าใช้รูปถ่าย ให้เซ็นด้วยหมึกเข้มบนกระดาษขาว เว็บจะตัดพื้นกระดาษออกให้'],
        questions: [
          ['เซ็น PDF บนมือถือได้หรือไม่', 'ได้ วาดลายเซ็นด้วยนิ้วบนหน้าจอได้เลย'],
          ['ผู้รับจะยอมรับลายเซ็นแบบนี้หรือไม่', 'ขึ้นอยู่กับผู้รับและชนิดของเอกสาร ควรถามผู้รับก่อน ถ้าเขาต้องการลายเซ็นดิจิทัลที่มีใบรับรอง ใช้ <a href="https://pdf.yrklab.com">โปรแกรม Windows</a>'],
        ],
      },
      en: {
        title: 'Sign a PDF free on a computer or phone | YRK PDF Web',
        description: 'Add your signature to a PDF by drawing it, typing your name or using a photo. The site does not keep it. Free, no sign-up, and files are not uploaded.',
        heading: 'Add a signature to a PDF',
        lead: 'Draw it with a finger or mouse, type your name, or use a photo of your signature.',
        choose: 'Choose a file to sign',
        name: 'Add a signature to a PDF',
        steps: ['Press "Choose a file to sign" and select a PDF.', 'Draw your signature, type your name or use a picture of your signature.', 'Drag the signature into place, and drag a corner to change its size.', 'Put it on the page, then press "Save PDF".'],
        notes: ['This is a picture of a signature on the page, not a digital signature with a certificate.', 'The site does not store your signature, so you will need to add it again next time.', 'For a photo, sign in dark ink on white paper. The site removes the paper background.'],
        questions: [
          ['Can I sign a PDF on my phone?', 'Yes. Draw your signature on the screen with your finger.'],
          ['Will this kind of signature be accepted?', 'That depends on the recipient and the document, so ask first. If they need a digital signature with a certificate, use the <a href="https://pdf.yrklab.com/en/">Windows program</a>.'],
        ],
      },
    },
  },
  {
    path: 'certified-copy-stamp/',
    tool: 'stamp',
    related: ['sign-pdf/', 'edit-pdf-text/', 'merge-pdf/'],
    texts: {
      th: {
        title: 'ประทับตราสำเนาถูกต้องบน PDF ฟรี | YRK PDF Web',
        description: 'ใส่ตรา "สำเนาถูกต้อง" พร้อมลายเซ็น วันที่ และข้อความ "ใช้สำหรับ" บน PDF ได้ในเบราว์เซอร์ ใช้ฟรี ไม่ต้องสมัคร ไฟล์ไม่ถูกอัปโหลด',
        heading: 'ประทับตราสำเนาถูกต้อง',
        lead: 'ใส่ตราสำเนาถูกต้องพร้อมลายเซ็นและวันที่ หรือเลือกตราอื่น เช่น อนุมัติ หรือจ่ายแล้ว',
        choose: 'เลือกไฟล์ที่จะประทับตรา',
        name: 'ประทับตราสำเนาถูกต้อง',
        steps: ['กด "เลือกไฟล์ที่จะประทับตรา" แล้วเลือก PDF หรือรูปถ่ายเอกสาร', 'เลือกแบบสำเร็จ "สำเนาถูกต้อง" หรือพิมพ์คำในตราเอง', 'ในตราสำเนาถูกต้อง ใส่ได้ว่าใช้สำหรับอะไร พร้อมวันที่และลายเซ็น', 'วางตราบนหน้า แล้วกด "บันทึก PDF"'],
        notes: ['ควรระบุว่าใช้สำหรับอะไร เช่น สมัครงาน เพื่อบอกผู้รับว่าสำเนานี้ให้ไว้ใช้กับเรื่องใด', 'เลือกให้ตราอยู่ที่จุดเดียวกันทุกหน้าได้', 'ตราเป็นภาพและข้อความบนหน้า ผู้รับเอกสารเป็นผู้ตัดสินว่ารับสำเนานี้หรือไม่'],
        questions: [
          ['ใช้กับรูปถ่ายเอกสารได้หรือไม่', 'ได้ เลือกรูป JPG หรือ PNG เว็บจะทำเป็นหน้า PDF แล้วให้ประทับตรา'],
          ['ทำตราภาษาอังกฤษได้หรือไม่', 'ได้ เลือกตราภาษาไทย อังกฤษ หรือสองภาษา'],
        ],
      },
      en: {
        title: 'Stamp a PDF: true copy, approved, paid | YRK PDF Web',
        description: 'Add a certified true copy stamp with a purpose, date and signature to a PDF, or an approved or paid stamp. Free, with no sign-up and no file uploads.',
        heading: 'Stamp a PDF',
        lead: 'Add a certified true copy stamp with a date and signature, or choose another, such as approved or paid.',
        choose: 'Choose a file to stamp',
        name: 'Stamp a PDF',
        steps: ['Press "Choose a file to stamp" and select a PDF or a photo of a document.', 'Choose a ready-made stamp or type your own words.', 'On a true copy stamp you can say what the copy is for, and add a date and your signature.', 'Put the stamp on the page, then press "Save PDF".'],
        notes: ['Say what the copy is for, such as a job application, so the recipient knows its purpose.', 'You can put the stamp in the same place on every page.', 'The stamp is a picture and text on the page. The recipient decides whether to accept the copy.'],
        questions: [
          ['Can I stamp a photo of a document?', 'Yes. Choose a JPG or PNG image. The site turns it into a PDF page that you can stamp.'],
          ['Can the stamp be in Thai?', 'Yes. Choose Thai, English or both languages.'],
        ],
      },
    },
  },
  {
    path: 'jpg-to-pdf/',
    tool: 'images',
    related: ['merge-pdf/', 'certified-copy-stamp/', 'sign-pdf/'],
    texts: {
      th: {
        title: 'แปลงรูป JPG และ PNG เป็น PDF ฟรี | YRK PDF Web',
        description: 'แปลงรูป JPG หรือ PNG หลายรูปเป็น PDF ไฟล์เดียว เรียงลำดับและเลือกขนาดหน้าได้ ใช้ฟรี ไม่ต้องสมัคร รูปไม่ถูกอัปโหลด',
        heading: 'แปลงรูปเป็น PDF',
        lead: 'รวมรูป JPG และ PNG หลายรูปเป็น PDF ไฟล์เดียว',
        choose: 'เลือกรูป',
        name: 'แปลงรูปเป็น PDF',
        steps: ['กด "เลือกรูป" แล้วเลือกรูปเดียวหรือหลายรูป', 'เรียงลำดับ และเลือกขนาดหน้าเป็น A4, Letter หรือตามขนาดรูป', 'หมุน ย้าย หรือลบหน้าได้ก่อนบันทึก', 'กด "บันทึก PDF" เพื่อดาวน์โหลด'],
        notes: ['ใช้ JPG, PNG, WebP และ GIF ได้', 'รูป HEIC จาก iPhone เปิดได้เฉพาะใน Safari', 'ทุกรูปรวมกันไม่เกิน 100 MB'],
        questions: [
          ['แปลงรูปในมือถือเป็น PDF ได้หรือไม่', 'ได้ เปิดหน้านี้ในเบราว์เซอร์ของมือถือ แล้วเลือกรูปจากเครื่อง'],
          ['แปลง PDF กลับเป็นรูปได้หรือไม่', 'ได้ ใช้เครื่องมือ "PDF เป็นรูป" ใน<a href="/#tools">หน้าแรก</a> บันทึกเป็น PNG หรือ JPEG ได้'],
        ],
      },
      en: {
        title: 'Convert JPG and PNG images to PDF free | YRK PDF Web',
        description: 'Turn several JPG or PNG images into one PDF. Set the order and the page size. Free, no sign-up, and images are not uploaded.',
        heading: 'Convert images to PDF',
        lead: 'Put several JPG and PNG images into one PDF.',
        choose: 'Choose images',
        name: 'Convert images to PDF',
        steps: ['Press "Choose images" and select one or more images.', 'Set the order, and make the pages A4, Letter or the size of each image.', 'Rotate, move or delete pages before you save.', 'Press "Save PDF" to download the file.'],
        notes: ['JPG, PNG, WebP and GIF images work.', 'HEIC photos from an iPhone only open in Safari.', 'All images together can be up to 100 MB.'],
        questions: [
          ['Can I turn photos on my phone into a PDF?', 'Yes. Open this page in the browser of your phone and choose photos from the device.'],
          ['Can I turn a PDF back into images?', 'Yes. Use "PDF to images" on the <a href="/en/#tools">home page</a> to save pages as PNG or JPEG.'],
        ],
      },
    },
  },
  {
    path: 'dwg-viewer/',
    tool: 'view',
    related: ['merge-pdf/', 'certified-copy-stamp/', 'split-pdf/'],
    texts: {
      th: {
        title: 'เปิดไฟล์ DWG ออนไลน์ฟรี ไม่ต้องติดตั้ง | YRK PDF Web',
        description: 'เปิดดูแบบ DWG และ DXF ในเบราว์เซอร์ แยกเลเยอร์ วัดระยะสองจุด และบันทึกเป็น PDF ใช้ฟรี ไม่ต้องสมัคร ไฟล์ไม่ถูกอัปโหลด',
        heading: 'เปิดไฟล์ DWG',
        lead: 'ดูแบบ DWG และ DXF แยกเลเยอร์ วัดระยะ และบันทึกเป็น PDF',
        choose: 'เลือกไฟล์ DWG หรือ DXF',
        name: 'เปิดไฟล์ DWG',
        steps: ['กด "เลือกไฟล์ DWG หรือ DXF" แล้วรอเว็บแปลงแบบในเครื่องของคุณ', 'ซูมและเลื่อนดูแบบ เปิดหรือปิดเลเยอร์ที่ต้องการ', 'ถ้าแบบระบุหน่วย เปิดไม้บรรทัดแล้วแตะสองจุดในส่วนเดียวกันของแผ่น เพื่อวัดระยะโดยประมาณ', 'กด "บันทึก PDF" ถ้าต้องการส่งแบบเป็น PDF'],
        notes: ['ไฟล์ละไม่เกิน 20 MB บนคอมพิวเตอร์ และ 5 MB บนมือถือ', 'เปิด DWG ตั้งแต่ R13 ถึงรูปแบบ 2018 ได้', 'แบบอาจแสดงต่างจากต้นฉบับ และส่วนที่เว็บแสดงไม่ได้จะไม่อยู่ใน PDF ที่บันทึก ตรวจเทียบกับต้นฉบับก่อนนำไปใช้', 'เปิดดูและบันทึกเป็น PDF ได้ แต่แก้หรือบันทึกกลับเป็น DWG ไม่ได้'],
        questions: [
          ['ต้องติดตั้งโปรแกรมเขียนแบบหรือไม่', 'ไม่ต้อง เว็บเปิดแบบในเบราว์เซอร์ได้เลย'],
          ['ทำไมวัดระยะไม่ได้', 'ถ้าแบบไม่ได้ระบุหน่วยหรือหน้านั้นไม่มีสเกล เว็บจะปิดไม้บรรทัดไว้เพื่อไม่ให้ได้ระยะผิด ถ้าวัดไม่ได้แค่บางจุด ให้เลือกสองจุดในส่วนเดียวกันของแผ่น'],
          ['วัดพื้นที่ในแบบได้หรือไม่', 'รุ่นเว็บวัดได้เฉพาะระยะระหว่างสองจุด ถ้าต้องการวัดพื้นที่ ใช้ <a href="https://pdf.yrklab.com/dwg-viewer/">โปรแกรม Windows</a> ซึ่งฟรีเหมือนกัน'],
        ],
      },
      en: {
        title: 'Free online DWG viewer, nothing to install | YRK PDF Web',
        description: 'View DWG and DXF drawings in your browser. Show or hide layers, measure between two points and save as PDF. Free, no sign-up, files are not uploaded.',
        heading: 'Open DWG drawings',
        lead: 'View DWG and DXF drawings, switch layers, measure distances and save as PDF.',
        choose: 'Choose a DWG or DXF file',
        name: 'Open DWG drawings',
        steps: ['Press "Choose a DWG or DXF file" and wait while the drawing is converted on your device.', 'Zoom and move around the drawing, and show or hide layers.', 'If the drawing names its unit, turn on the ruler and tap two points in the same part of the sheet for an approximate distance.', 'Press "Save PDF" to share the drawing as a PDF.'],
        notes: ['A drawing can be up to 20 MB on a computer and 5 MB on a phone.', 'DWG files from R13 up to the 2018 format open.', 'The drawing may look different from the original, and anything the site cannot show is also missing from the saved PDF. Compare it with the original before you use it.', 'You can view a drawing and save it as PDF, but not edit it or save it as DWG again.'],
        questions: [
          ['Do I need a CAD program?', 'No. The drawing opens in your browser.'],
          ['Why can I not measure?', 'If the drawing does not name its unit, or the page has no scale, the ruler stays off so that it does not give a wrong distance. If only some points do not work, choose two in the same part of the sheet.'],
          ['Can I measure areas?', 'The web version measures only between two points. To measure areas, use the <a href="https://pdf.yrklab.com/en/dwg-viewer/">Windows program</a>, which is also free.'],
        ],
      },
    },
  },
];
