// A fictional event with mistakes planted on purpose, to demo every kind of check.
// The page copy is in Spanish, like the real event pages Poseidon is built for.

export const SAMPLE_BRIEF = {
  name: 'Carrera Demo del Lago 2027',
  date: '2027-06-13',
  startTime: '07:00',
  endTime: '08:00', // Planted: too early for a 21 km race.
  venue: 'Parque Demo del Lago',
  registrationClose: '2027-06-06',
  kitPickup: '2027-06-11',
  contact: '',
  distances: [
    { label: 'Media Maratón 21 km', km: 21.1, price: 190000, startTime: '07:00' },
    { label: '10 km', km: 10, price: 150000, startTime: '07:15' },
    { label: '5 km', km: 5, price: 120000, startTime: '07:15' },
  ],
};

// Planted: 10 km price differs from the brief, and "preventa" capitalization is mixed.
export const SAMPLE_TICKETS = `Ticket\tPrecio\tCantidad
Media Maratón 21 km - 1ra Preventa\tGs. 190.000\tAGREGAR
10 km - 1ra Preventa\tGs. 140.000\tAGREGAR
5 km - 1ra preventa\tGs. 120.000\tAGREGAR`;

export const SAMPLE_PAGE = `<!DOCTYPE html>
<html lang="es">
<head>
  <title>Eventos · Carrera Demo del Lago 2027</title>
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "Event",
    "name": "Carrera Demo del Lago",
    "startDate": "2027-06-13T07:00:00",
    "endDate": "2027-06-13T08:00:00",
    "location": { "@type": "Place", "name": "Parque Demo del Lago, San Bernardino" },
    "offers": { "@type": "AggregateOffer", "lowPrice": 120000, "highPrice": 190000, "priceCurrency": "PYG", "offerCount": 3 }
  }
  </script>
</head>
<body>
  <nav><a href="#">Inicio</a> <a href="#">Eventos</a></nav>
  <main>
    <img src="images/sample-banner.svg" alt="Carrera Demo del Lago 2027">
    <h1>Carrera Demo del Lago 2027</h1>
    <p>Domingo, 13 de junio de 2027 a las 07:00 hrs</p>
    <p>Desde</p>
    <p>Gs. 120.000</p>
    <p><a href="https://drive.google.com/file/d/demo-reglamento/view">Reglamento</a></p>

    <h2>Lugar de largada</h2>
    <p>Parque Demo del Lago, frente al anfiteatro.</p>

    <h2>Horarios de largada</h2>
    <p>Media Maratón (21 km): 07:00 hs</p>
    <p>10 km: 07:30 hs</p>
    <p>5K: 07:15 hs</p>

    <h2>Circuitos</h2>
    <img src="images/sample-route.svg">
    <p>El circuito de 21 km da dos vueltas al lago. Los de 10 km y 5 km recorren la costanera.</p>

    <h2>Retiro de kits</h2>
    <p>Viernes 11 de junio, de 10:00 a 19:00, en el club. Si no podés venir, completá la
      autorización y otra persona puede retirar tu kit el sábado 13 de junio.</p>
    <img src="images/sample-kit.jpg" alt="Remera y medalla de la carrera">

    <h2>Inscripcion</h2>
    <p>Las inscripciones cierran cuando se agoten los cupos. Para más información de de la carrera,
      <a href="http://demorunning.example/info">clic aquí</a>.</p>
    <p>Premiación: TBD</p>
    <p><a href="#">Descargar autorización de retiro</a></p>
    <p><a href="https://www.instagram.com/demorunningclub">@demorunningclub</a></p>
  </main>
  <footer><a href="#">Términos</a> <a href="#">Privacidad</a></footer>
</body>
</html>`;
